// The FHEVM grimoire: the interface of server/grimoire.js, backed by BlindBrewGrimoire.sol on
// Sepolia (contracts/, issue #1). The table and the stone locks live on chain as ciphertexts;
// this server never holds them.
//
//   createFhevmGrimoire() -> createRoom(encrypted locks): the contract draws the table under FHE
//   mix(ingredients)      -> brew(): an FHE.add over the table, kept as a ciphertext
//   drink(handle)         -> drink() + Zama relayer public decryption + finalizeDrink(), which
//                            checks the KMS proof on chain: only the potion's effect comes out
//   unlocks(spot, fx)     -> askStone() (+ public decryption + finalizeStone()): yes/no only
//   reveal()              -> revealGrimoire() + public decryption + finalizeReveal(), at the end
//
// mix() answers at once with a local potion handle and brews in the background, so the game never
// waits for a block; drink(), unlocks() and reveal() wait for the chain and return a Promise.
// drink() and unlocks() answer as soon as the KMS proof passed the contract's check in simulation
// (the finalize's gas estimate), a block before it is mined; the mined finalize stays the truth,
// and `onRevoked` takes back an effect or a stone it contradicts. reveal() waits for it. All
// chain access goes through `chain` (server/sepoliaChain.js, or a mock in the tests): this module
// is the game logic around it, with no I/O of its own. The contract's index orders and decoders
// come from contracts/src/blindBrewGrimoire.ts, the one place that defines them.
//
// Telemetry (shared/fheTelemetry.js): fheRoom() is the room event, `onTelemetry` receives every
// stage of every operation, with only what is public on chain anyway: ciphertext handles,
// transaction hashes, a digest of the KMS proof, and a stone's yes/no.

import { createHash, randomBytes } from 'node:crypto';
import { effectOf, isRecipe } from './grimoire.js';
import { ingredientIndexes, revealedTable, STONES, toGameSums } from '../contracts/src/blindBrewGrimoire.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Telemetry digest of a KMS decryption proof (the proof itself is long and already on chain). */
const proofDigest = (proof) => `0x${createHash('sha256').update(String(proof)).digest('hex')}`;

/**
 * Run `fn` until it resolves, at most `tries` times, waiting `delayMs` (doubling) in between.
 * Only for steps that are safe to repeat: the relayer cannot decrypt a handle until it has seen
 * the transaction that made it public, and RPC calls fail transiently. `policy(err)` (the chain's
 * `retryPolicy`) may stop early on an error that retrying cannot fix (a revert, a bad config), or
 * set the delay the server asked for (a rate limit's Retry-After).
 * `onRetry(err, attempt, delayMs)` hears each failure that is tried again (for the relay's log).
 * @param {{ tries?: number, delayMs?: number, wait?: (ms: number) => Promise<void>,
 *   policy?: (err: unknown) => { retry: boolean, delayMs?: number },
 *   onRetry?: (err: unknown, attempt: number, delayMs: number) => void }} [options]
 */
export async function retry(fn, { tries = 5, delayMs = 2000, wait = sleep, policy = () => ({ retry: true }), onRetry = () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const next = policy(err);
      if (attempt >= tries || !next.retry) throw err;
      const ms = next.delayMs ?? delayMs * 2 ** (attempt - 1);
      onRetry(err, attempt, ms);
      await wait(ms);
    }
  }
}

/**
 * @typedef {{ size: number, gravity: number, speed: number, backfire: boolean }} PotionEffect
 * @typedef {{ abiEncodedClearValues: string, decryptionProof: string }} Decrypted
 * @typedef {{
 *   chainId: number, address: string,
 *   createRoom(): Promise<{ roomId: bigint, handle: string, txHash: string }>,
 *   brew(roomId: bigint, ingredientIds: number[]): Promise<{ potionId: bigint, handle: string, txHash: string }>,
 *   discard(roomId: bigint, potionId: bigint): Promise<{ txHash: string }>,
 *   drink(roomId: bigint, potionId: bigint): Promise<{ handle: string, txHash: string }>,
 *   finalizeDrink(roomId: bigint, potionId: bigint, decrypted: Decrypted): Promise<{ effect: PotionEffect, txHash: string | null }>,
 *   askStone(roomId: bigint, potionId: bigint, stone: number): Promise<{ questionId: bigint, opens?: boolean, handle?: string, txHash: string }>,
 *   finalizeStone(roomId: bigint, questionId: bigint, decrypted: Decrypted): Promise<{ opens: boolean, txHash: string | null }>,
 *   revealGrimoire(roomId: bigint): Promise<{ handles: string[], txHash: string }>,
 *   finalizeReveal(roomId: bigint, decrypted: Decrypted): Promise<{ table: (number | bigint)[], locks: (number | bigint)[], txHash: string }>,
 *   publicDecrypt(handles: string[]): Promise<Decrypted>,
 *   retryPolicy?: (err: unknown) => { retry: boolean, delayMs?: number },
 *   describeError?: (err: unknown) => string,
 * }} GrimoireChain
 * Every finalize* returns the values the contract verified against the KMS proof: from its event,
 * or from its storage with a null txHash when another sender mined that finalize first.
 * `createRoom`'s handle is the room's first table ciphertext. `askStone` answers at once (`opens`)
 * when the effect reaches no goal, else hands back the encrypted answer's `handle`.
 * `retryPolicy` and `describeError` are optional: which failures are worth retrying, and a
 * readable message (a contract's custom error name, a relayer status) for `chain.error`.
 */

/**
 * @param {{ chain: GrimoireChain, onChange?: () => void, onTelemetry?: (event: object) => void,
 *   onRevoked?: (ev: { kind: 'drink', potion: string } | { kind: 'unlock', potion: string, spot: string }) => void,
 *   retryOptions?: Parameters<typeof retry>[1], log?: Pick<Console, 'error' | 'info'> }} options
 * `onChange` fires whenever the on-chain status changes (room created, potion sealed, decrypting...).
 * `onRevoked` fires when a mined finalize contradicts an answer given early: the effect of potion
 * `potion` (a local handle), or the "yes" that let a stone leave spot `spot`, no longer holds.
 */
export function createFhevmGrimoire({ chain, onChange = () => {}, onTelemetry = () => {}, onRevoked = () => {}, retryOptions, log = console }) {
  const status = { roomId: null, handle: null, createTx: null, error: null };
  /** @type {Map<string, { state: 'brewing' | 'sealed' | 'decrypting' | 'drunk' | 'discarded' | 'failed', brewed: Promise<{ potionId: bigint }>, handle?: string, tx?: string }>} */
  const potions = new Map();
  /** "potion handle:stone" -> the contract's answer, asked once per potion and stone */
  const answers = new Map();
  let asking = 0;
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

  /**
   * Ask the contract whether the drunk potion `potion` opens stone `stone`. Answers once the KMS
   * proof passed the contract's check in simulation; `revoke()` runs if the mined finalize then
   * disagrees with a "yes" (or fails), so the lab can take the stone back.
   */
  async function ask(potion, stone, by, revoke) {
    const stage = operation('unlock', by);
    stage('pending', { step: 'sending' });
    try {
      const roomId = await room;
      const { potionId } = await potion.brewed;
      await potion.verified; // askStone needs the drink finalized on chain
      const asked = await chain.askStone(roomId, potionId, stone, mining(stage, 'pending'));
      if (asked.opens !== undefined) {
        // The effect reaches no goal: the contract answered in plain, no lock was read
        stage('verified', { tx: asked.txHash, result: asked.opens ? 'yes' : 'no' });
        return asked.opens;
      }
      stage('decrypting', { handle: asked.handle, tx: asked.txHash, step: 'kms' });
      const { checked, done } = await decryptAndFinalize([asked.handle], (d, progress) => chain.finalizeStone(roomId, asked.questionId, d, progress), stage, 'opens');
      const verified = done.then(({ opens, txHash, proof }) => {
        stage('verified', { tx: txHash, proof, result: opens ? 'yes' : 'no' });
        return opens;
      });
      const early = await checked;
      if (early === null) return await verified;
      verified.then(
        (opens) => opens !== early && early && revoke(),
        (err) => {
          stage('failed');
          fail('finalizeStone', err);
          if (early) revoke();
        },
      );
      return early;
    } catch (err) {
      stage('failed');
      throw err;
    }
  }

  const grimoire = {
    /** The room's createRoom transaction: it holds the sealed (encrypted) table and locks. */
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

    /** Brew in the background; returns a local potion handle at once. `by`: brewer's name. */
    mix(ingredients, by) {
      if (!isRecipe(ingredients)) throw new Error('invalid recipe');
      const handle = `p_${randomBytes(8).toString('hex')}`;
      const ids = ingredientIndexes(ingredients);
      const potion = { state: 'brewing' };
      const stage = operation('brew', by);
      stage('pending', { step: 'sending' });
      potion.brewed = room
        .then((roomId) => retry(() => chain.brew(roomId, ids, mining(stage, 'pending')), retrying))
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
        const { checked, done } = await decryptAndFinalize([drunk.handle], (d, progress) => chain.finalizeDrink(roomId, potionId, d, progress), stage, 'effect');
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
     * Does a player under effect `fx` open the challenge spot `spot`? The contract compares the
     * potion behind `fx` with the stone's encrypted lock and decrypts the boolean only. No potion
     * (or one this room did not brew): false, like the neutral reach. Resolves false on a chain
     * failure, which a later try asks again.
     */
    async unlocks(spot, fx, by) {
      const stone = STONES.indexOf(spot);
      const potion = fx?.potion && potions.get(fx.potion);
      if (stone < 0 || potion?.state !== 'drunk') return false;
      const key = `${fx.potion}:${stone}`;
      if (!answers.has(key)) {
        asking += 1;
        onChange();
        const revoke = () => {
          answers.delete(key);
          onRevoked({ kind: 'unlock', potion: fx.potion, spot });
        };
        const answer = ask(potion, stone, by, revoke).finally(() => {
          asking -= 1;
          onChange();
        });
        answers.set(key, answer);
        answer.catch((err) => {
          answers.delete(key);
          fail('askStone', err);
        });
      }
      return answers.get(key).catch(() => false);
    },

    /**
     * End of game: the 8 table rows and 3 locks, publicly decrypted with a KMS proof checked on
     * chain by finalizeReveal. Resolves to null on a chain failure. Called once; later calls share it.
     */
    reveal() {
      revealing ??= (async () => {
        const stage = operation('reveal');
        stage('pending', { step: 'sending' });
        try {
          const roomId = await room;
          // One batch, in the event's order (the proof is bound to it): 8 euint32 + 3 euint8 =
          // 280 bits, well within the relayer's 2048-bit limit per public decryption
          const requested = await chain.revealGrimoire(roomId, mining(stage, 'pending'));
          stage('decrypting', { handle: requested.handles[0], tx: requested.txHash, step: 'kms' });
          // The reveal waits for its mined finalize: the verdict needs the proof checked on chain
          const { done } = await decryptAndFinalize(requested.handles, (d, progress) => chain.finalizeReveal(roomId, d, progress), stage);
          const { table, locks, txHash, proof } = await done;
          stage('verified', { tx: txHash, proof });
          return {
            ...revealedTable(table, locks),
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
        asking,
        error: status.error,
      };
    },

    /** One potion's on-chain status: its state, ciphertext handle and brew transaction. */
    potionInfo(handle) {
      const potion = potions.get(handle);
      return potion ? { state: potion.state, handle: potion.handle ?? null, tx: potion.tx ?? null } : null;
    },
  };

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
