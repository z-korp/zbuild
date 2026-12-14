// The FHEVM grimoire: the interface of shared/grimoire.js, backed by BlindBrewGrimoire.sol on
// Sepolia (contracts/). The ingredient table lives on chain as ciphertexts; this server never
// holds it.
//
//   createFhevmGrimoire() -> createRoom(): the contract draws the table under FHE
//   mix(ingredients)      -> brew(): an FHE.add over the table, kept as a ciphertext; with the
//                            brewer's session address, also a private tasting note (is it
//                            unstable?) that the contract grants to that address alone
//   clue(key, by, player) -> sealClue(): one property of one ingredient, picked by the contract
//                            and granted to the player's session address alone
//   drink(handle)         -> drink() + Zama relayer public decryption + finalizeDrink(), which
//                            checks the KMS proof on chain: only the potion's effect comes out
//   unlocks(spot, fx)     -> the public stone rule on the proven effect, answered at once; the first
//                            opening of each stone is then recorded on chain with openStone(), which
//                            checks the same rule on the stored effect (the third one wins the room)
//   reveal()              -> revealGrimoire() + public decryption + finalizeReveal(), at the end
//
// mix() answers at once with a local potion handle and brews in the background, so the game never
// waits for a block; drink() and reveal() wait for the chain and return a Promise. drink()
// answers as soon as the KMS proof passed the contract's check in simulation (the finalize's gas
// estimate), a block before it is mined; the mined finalize stays the truth, and `onRevoked` takes
// back an effect it contradicts (and the stones it opened). reveal() waits for it. All chain
// access goes through `chain` (server/sepoliaChain.js, or a mock in the tests): this module is the
// game logic around it, with no I/O of its own. The contract's index orders and decoders come from
// contracts/src/blindBrewGrimoire.ts, the one place that defines them.
//
// Telemetry (shared/fheTelemetry.js): fheRoom() is the room event, `onTelemetry` receives every
// stage of every operation, with only what is public on chain anyway: ciphertext handles,
// transaction hashes, a digest of the KMS proof, and which stone a proven effect opened.

import { createHash, randomBytes } from 'node:crypto';
import { retry } from './retry.js';
import { effectOf, isRecipe, opensStone } from './grimoire.js';
import { ingredientIndexes, MAX_CLUES, revealedTable, STONES, toGameSums } from '../contracts/src/blindBrewGrimoire.ts';

/** Telemetry digest of a KMS decryption proof (the proof itself is long and already on chain). */
const proofDigest = (proof) => `0x${createHash('sha256').update(String(proof)).digest('hex')}`;

/**
 * @typedef {{ size: number, gravity: number, speed: number, backfire: boolean }} PotionEffect
 * @typedef {{ abiEncodedClearValues: string, decryptionProof: string }} Decrypted
 * @typedef {{
 *   chainId: number, address: string,
 *   createRoom(): Promise<{ roomId: bigint, handle: string, txHash: string }>,
 *   brew(roomId: bigint, ingredientIds: number[], brewer: string | null): Promise<{ potionId: bigint, handle: string, noteHandle: string | null, txHash: string }>,
 *   sealClue(roomId: bigint, player: string): Promise<{ handle: string, txHash: string }>,
 *   discard(roomId: bigint, potionId: bigint): Promise<{ txHash: string }>,
 *   drink(roomId: bigint, potionId: bigint): Promise<{ handle: string, txHash: string }>,
 *   finalizeDrink(roomId: bigint, potionId: bigint, ingredientCount: number, decrypted: Decrypted): Promise<{ effect: PotionEffect, txHash: string | null }>,
 *   openStone(roomId: bigint, potionId: bigint, stone: number): Promise<{ won: boolean, txHash: string }>,
 *   revealGrimoire(roomId: bigint): Promise<{ handles: string[], txHash: string | null, table?: (number | bigint)[] }>,
 *   finalizeReveal(roomId: bigint, decrypted: Decrypted): Promise<{ table: (number | bigint)[], txHash: string | null }>,
 *   publicDecrypt(handles: string[]): Promise<Decrypted>,
 *   retryPolicy?: (err: unknown) => { retry: boolean, delayMs?: number },
 *   describeError?: (err: unknown) => string,
 * }} GrimoireChain
 * Every finalize* returns the values the contract verified against the KMS proof: from its event,
 * or from its storage with a null txHash when another sender mined that finalize first.
 * `createRoom`'s handle is the room's first table ciphertext.
 * `retryPolicy` and `describeError` are optional: which failures are worth retrying, and a
 * readable message (a contract's custom error name, a relayer status) for `chain.error`.
 */

/**
 * @param {{ chain: GrimoireChain, onChange?: () => void, onTelemetry?: (event: object) => void,
 *   onRevoked?: (ev: { kind: 'drink', potion: string }) => void,
 *   retryOptions?: Parameters<typeof retry>[1], log?: Pick<Console, 'error' | 'info'> }} options
 * `onChange` fires whenever the on-chain status changes (room created, potion sealed, decrypting...).
 * `onRevoked` fires when a mined finalize contradicts an effect given early: the effect of potion
 * `potion` (a local handle) no longer holds, nor the stones it opened.
 */
export function createFhevmGrimoire({ chain, onChange = () => {}, onTelemetry = () => {}, onRevoked = () => {}, retryOptions, log = console }) {
  const status = { roomId: null, handle: null, createTx: null, error: null, won: false };
  /** Stones recorded on chain (openStone), by spot: the first opening of each. */
  const stoneRecords = new Map();
  /** @type {Map<string, { state: 'brewing' | 'sealed' | 'decrypting' | 'drunk' | 'discarded' | 'failed', brewed: Promise<{ potionId: bigint }>, handle?: string, tx?: string }>} */
  const potions = new Map();
  /** Private clues sealed on chain, by player key (their seat): MAX_CLUES at most, as the contract allows. */
  const clues = new Map();
  let revealing = null;
  let ops = 0;

  const retrying = {
    policy: chain.retryPolicy,
    onRetry: (err, attempt, ms) => log.info?.(`[grimoire] retry ${attempt} in ${ms} ms: ${chain.describeError?.(err) ?? err?.message ?? err}`),
    ...retryOptions,
  };
  const fail = (what, err) => {
    status.error = `${what}: ${chain.describeError?.(err) ?? err?.shortMessage ?? err?.message ?? err}`;
    log.error(`[grimoire] ${status.error}`);
    onChange();
  };

  /** A chain call's `progress`: its transaction is out, reported under `stageName` with its tx. */
  const mining = (stage, stageName, step = 'mining') => ({ tx }) => tx && stage(stageName, { step, tx });

  /** One telemetry operation: `stage(name, fields)` reports each of its stages under one id. */
  function operation(op, by) {
    const id = `${op}-${++ops}`;
    return (stage, fields) => onTelemetry({ kind: 'op', id, op, stage, by, ...fields });
  }

  /**
   * Public decryption with a proof (retried until the relayer has it), checked on chain by
   * `finalize(decrypted, progress)`. `stage` hears the proof's transaction on its way (the caller
   * reported the 'kms' step with the handle). Returns two promises:
   *   checked  the value the finalize will publish (its `key` field, from the chain's 'checked'
   *            progress), as soon as the contract accepted the KMS proof in simulation, before the
   *            block; null when the chain never said so (then only `done` counts)
   *   done     the finalize's mined result, the source of truth
   */
  async function decryptAndFinalize(handles, finalize, stage, key) {
    const decrypted = await retry(() => chain.publicDecrypt(handles), retrying);
    stage('decrypting', { step: 'proving' });
    let check;
    const checked = new Promise((resolve) => (check = resolve));
    const done = finalize(decrypted, (p) => (p.step === 'checked' ? check(p[key] ?? null) : mining(stage, 'decrypting', 'proving')(p))).then(
      (result) => ({ ...result, proof: proofDigest(decrypted.decryptionProof) }),
    );
    done.then(() => check(null), () => check(null)); // no early value once it is mined or failed
    return { checked, done };
  }

  const sameEffect = (a, b) => a.backfire === b.backfire && (a.backfire || (a.size === b.size && a.gravity === b.gravity && a.speed === b.speed));

  const grimoire = {
    /** The room's createRoom transaction: it holds the sealed (encrypted) table. */
    commitment: 'pending',

    /** The room event of the telemetry. */
    fheRoom() {
      return {
        kind: 'room',
        mode: 'fhevm',
        chainId: chain.chainId,
        contract: chain.address,
        roomId: status.roomId ?? undefined,
        handle: status.handle ?? undefined,
        tx: status.createTx ?? undefined,
      };
    },

    /**
     * Brew in the background; returns a local potion handle at once. `by`: brewer's name.
     * `brewer`: the brewer's verified session address, which alone gets the potion's tasting note
     * (see tastingNote); null for none (a player with no session, a bot).
     */
    mix(ingredients, by, brewer = null) {
      if (!isRecipe(ingredients)) throw new Error('invalid recipe');
      const handle = `p_${randomBytes(8).toString('hex')}`;
      const ids = ingredientIndexes(ingredients);
      const potion = { state: 'brewing', ingredientCount: ids.length };
      const stage = operation('brew', by);
      stage('pending', { step: 'sending' });
      potion.brewed = room
        .then((roomId) => retry(() => chain.brew(roomId, ids, brewer, mining(stage, 'pending')), retrying))
        .then((brewed) => {
          if (potion.state === 'brewing') potion.state = 'sealed';
          potion.handle = brewed.handle;
          potion.tx = brewed.txHash;
          stage('sealed', { handle: brewed.handle, tx: brewed.txHash });
          onChange();
          return brewed;
        });
      potion.brewed.catch((err) => {
        potion.state = 'failed';
        stage('failed');
        fail('brew', err);
      });
      potions.set(handle, potion);
      onChange();
      return handle;
    },

    /**
     * The private clue of the player `key` (their seat), sealed on chain for `player`, their
     * verified session address: resolves to where it is ({ roomId, contract, chainId }), for that
     * player's browser to read clueOf() and decrypt it (Zama user decryption). This relay never
     * learns its value. Null without a session address, once MAX_CLUES are sealed, or on a failure.
     */
    clue(key, by, player = null) {
      if (!clues.has(key)) {
        if (!player || clues.size >= MAX_CLUES) return Promise.resolve(null);
        const stage = operation('clue', by);
        stage('pending', { step: 'sending' });
        const sealed = room
          .then((roomId) => retry(() => chain.sealClue(roomId, player, mining(stage, 'pending')), retrying))
          .then(
            ({ handle, txHash }) => {
              stage('sealed', { handle, tx: txHash });
              return { roomId: status.roomId, contract: chain.address, chainId: chain.chainId };
            },
            (err) => {
              // A round plays on without a clue: not a chain error for the HUD (a contract
              // deployed before sealClue existed refuses every one of them)
              stage('failed');
              log.error(`[grimoire] sealClue: ${chain.describeError?.(err) ?? err?.shortMessage ?? err?.message ?? err}`);
              return null;
            },
          );
        clues.set(key, sealed);
      }
      return clues.get(key);
    },

    /** Resolves to the verified effect, or null for an unknown or drunk handle, or a chain failure. */
    async drink(handle, by) {
      const potion = potions.get(handle);
      if (potion?.state !== 'brewing' && potion?.state !== 'sealed') return null;
      potion.state = 'decrypting';
      const stage = operation('drink', by);
      stage('pending', { handle: potion.handle, step: 'sending' });
      onChange();
      try {
        const roomId = await room;
        const { potionId } = await potion.brewed;
        const drunk = await chain.drink(roomId, potionId, mining(stage, 'pending'));
        stage('decrypting', { handle: drunk.handle, tx: drunk.txHash, step: 'kms' });
        const { checked, done } = await decryptAndFinalize([drunk.handle], (d, progress) => chain.finalizeDrink(roomId, potionId, potion.ingredientCount, d, progress), stage, 'effect');
        potion.verified = done.then(({ effect, txHash, proof }) => {
          potion.state = 'drunk';
          stage('verified', { tx: txHash, proof });
          onChange();
          return { effect, txHash };
        });
        const chainInfo = (finalizeTx) => ({ potion: potionId.toString(), drinkTx: drunk.txHash, finalizeTx });
        const early = await checked;
        if (early === null) {
          const { effect, txHash } = await potion.verified;
          return { ...effectOf(toGameSums(effect)), chain: chainInfo(txHash) };
        }
        // The KMS proof passed the contract's own check: the effect applies now, before the block.
        // The mined finalize stays the truth: a different effect or a failure takes it back.
        potion.state = 'drunk';
        onChange();
        potion.verified.then(
          ({ effect }) => sameEffect(effect, early) || onRevoked({ kind: 'drink', potion: handle }),
          (err) => {
            potion.state = 'failed';
            stage('failed');
            fail('drink', err);
            onRevoked({ kind: 'drink', potion: handle });
          },
        );
        return { ...effectOf(toGameSums(early)), chain: chainInfo(null) };
      } catch (err) {
        potion.state = 'failed';
        stage('failed');
        fail('drink', err);
        return null;
      }
    },

    /** Forget a potion without drinking it: the contract marks it discarded, never decrypted. */
    discard(handle) {
      const potion = potions.get(handle);
      if (!potion) return;
      potions.delete(handle);
      if (potion.state !== 'brewing' && potion.state !== 'sealed') return;
      potion.state = 'discarded';
      Promise.all([room, potion.brewed])
        .then(([roomId, { potionId }]) => chain.discard(roomId, potionId))
        .catch((err) => fail('discard', err));
      onChange();
    },

    /**
     * Does a player under effect `fx` open the challenge spot `spot`? A public rule: stone s opens
     * with goal s, from the drunk potion's effect, which the KMS proof already vouched for. No
     * potion of this room, or one not drunk yet: false. The first opening of each stone is then
     * recorded on chain (openStone), once that potion's finalize is mined: the contract checks the
     * rule again on the effect it stored, and the third stone wins the room.
     */
    unlocks(spot, fx, by) {
      const potion = fx?.potion && potions.get(fx.potion);
      if (!STONES.includes(spot) || potion?.state !== 'drunk') return false;
      const opens = opensStone(spot, fx);
      if (opens && !stoneRecords.has(spot)) stoneRecords.set(spot, recordStone(spot, potion, by));
      return opens;
    },

    /**
     * End of game: the 8 table rows, publicly decrypted with a KMS proof checked on
     * chain by finalizeReveal. Resolves to null on a chain failure. Called once; later calls share it.
     */
    reveal() {
      revealing ??= (async () => {
        const stage = operation('reveal');
        stage('pending', { step: 'sending' });
        try {
          const roomId = await room;
          // Every proven effect and stone first: the round's outcome is on chain before it closes
          await Promise.allSettled([...[...potions.values()].map((p) => p.verified), ...stoneRecords.values()].filter(Boolean));
          // One batch, in the event's order (the proof is bound to it): 8 euint32 = 256 bits,
          // well within the relayer's 2048-bit limit per public decryption
          const requested = await chain.revealGrimoire(roomId, mining(stage, 'pending'));
          if (requested.table) {
            stage('verified', { ...(requested.txHash && { tx: requested.txHash }) });
            return {
              ...revealedTable(requested.table),
              chain: { ...grimoire.info(), revealTx: requested.txHash ?? null, finalizeTx: null },
            };
          }
          stage('decrypting', { handle: requested.handles[0], ...(requested.txHash && { tx: requested.txHash }), step: 'kms' });
          // The reveal waits for its mined finalize: the verdict needs the proof checked on chain
          const { done } = await decryptAndFinalize(requested.handles, (d, progress) => chain.finalizeReveal(roomId, d, progress), stage);
          const { table, txHash, proof } = await done;
          stage('verified', { tx: txHash, proof });
          return {
            ...revealedTable(table),
            chain: { ...grimoire.info(), revealTx: requested.txHash, finalizeTx: txHash },
          };
        } catch (err) {
          stage('failed');
          fail('reveal', err);
          return null;
        }
      })();
      return revealing;
    },

    /**
     * The on-chain room id once it is won (RoomWon mined: every stone recorded with a proven
     * effect), after waiting for the stones still being recorded; null when the chain did not
     * record the win. What a MushySkins reward needs (server/skinRewards.js).
     */
    async wonRoom() {
      const roomId = await room.catch(() => null);
      await Promise.allSettled(stoneRecords.values());
      return status.won ? roomId : null;
    },

    /** On-chain status for room snapshots: no secret in it, only ids, counts and transactions. */
    info() {
      const count = (state) => [...potions.values()].filter((p) => p.state === state).length;
      return {
        chainId: chain.chainId,
        contract: chain.address,
        roomId: status.roomId,
        createTx: status.createTx,
        brewing: count('brewing'),
        decrypting: count('decrypting'),
        won: status.won,
        error: status.error,
      };
    },

    /**
     * Where a potion's private tasting note is, once brewed: the ciphertext handle and the contract
     * its brewer decrypts it with (Zama user decryption, signed by the brewer's session key). Only
     * public data: this relay cannot decrypt it. Null for an unknown potion, one brewed without a
     * brewer, or a failed brew.
     */
    async tastingNote(handle) {
      const potion = potions.get(handle);
      const brewed = await potion?.brewed.catch(() => null);
      return brewed?.noteHandle ? { handle: brewed.noteHandle, contract: chain.address, chainId: chain.chainId } : null;
    },

    /** One potion's on-chain status: its state, ciphertext handle and brew transaction. */
    potionInfo(handle) {
      const potion = potions.get(handle);
      return potion ? { state: potion.state, handle: potion.handle ?? null, tx: potion.tx ?? null } : null;
    },
  };

  /** openStone for `spot`, after `potion`'s finalize is mined; resolves when recorded or failed. */
  async function recordStone(spot, potion, by) {
    const stage = operation('unlock', by);
    stage('pending', { step: 'sending', result: 'yes' });
    try {
      const [roomId, { potionId }] = await Promise.all([room, potion.brewed]);
      await potion.verified; // the contract checks the rule on the stored effect: it must be stored
      const { won, txHash } = await retry(
        () => chain.openStone(roomId, potionId, STONES.indexOf(spot), mining(stage, 'pending')),
        retrying,
      );
      stage('verified', { tx: txHash, result: 'yes' });
      if (won) status.won = true;
      onChange();
    } catch (err) {
      stage('failed');
      fail('openStone', err);
    }
  }

  const room = retry(() => chain.createRoom(), retrying).then((created) => {
    status.roomId = created.roomId.toString();
    status.handle = created.handle;
    status.createTx = created.txHash;
    grimoire.commitment = created.txHash;
    onTelemetry(grimoire.fheRoom());
    onChange();
    return created.roomId;
  });
  room.catch((err) => fail('createRoom', err));

  return grimoire;
}
