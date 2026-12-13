import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { BlindBrewGrimoire, BlindBrewGrimoire__factory } from "../types";
import { Game, jsGoalMask, loadGame, sumOf, toTable, unpack } from "./helpers/game";

// Indexes shared with the game: ingredients in server/grimoire.js INGREDIENTS order, goals in
// shared/level.js POTION_GOALS order, stones in STONE_SPOTS order.
const STONE = { island: 0, ledge: 1, burrow: 2 };
const POTION = { None: 0n, Brewed: 1n, Drinking: 2n, Drunk: 3n, Discarded: 4n };
const ROOM = { None: 0n, Active: 1n, Revealing: 2n, Revealed: 3n };
const HCU_LIMIT = 20_000_000;
const HCU_DEPTH_LIMIT = 5_000_000;
/** brew()'s brewer when no tasting note is wanted (a bot). */
const NO_BREWER = ethers.ZeroAddress;

describe("BlindBrewGrimoire", function () {
  let game: Game;
  let host: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;
  let grimoire: BlindBrewGrimoire;
  let address: string;
  before(async function () {
    if (!fhevm.isMock) {
      console.warn("This suite runs on the FHEVM mock only (npx hardhat test)");
      this.skip();
    }
    game = await loadGame();
    [host, player, stranger] = await ethers.getSigners();
  });

  beforeEach(async function () {
    const factory = (await ethers.getContractFactory("BlindBrewGrimoire")) as BlindBrewGrimoire__factory;
    grimoire = await factory.deploy();
    address = await grimoire.getAddress();
  });

  /** Zama's KMS verifier, at the address FHE.checkSignatures calls: a bad proof reverts with its errors. */
  const kmsVerifierErrors = new ethers.Interface([
    "error KMSInvalidSigner(address invalidSigner)",
    "error EmptyDecryptionProof()",
  ]);
  const verifier = () => new ethers.Contract(address, kmsVerifierErrors, host);

  async function createRoom(from = host): Promise<bigint> {
    await (await grimoire.connect(from).createRoom()).wait();
    return grimoire.roomCount();
  }

  async function brew(roomId: bigint, ids: number[], brewer = NO_BREWER): Promise<bigint> {
    await (await grimoire.brew(roomId, ids, brewer)).wait();
    return (await grimoire.roomInfo(roomId)).potionCount;
  }

  /** drink + relayer publicDecrypt + finalizeDrink, as the server adapter will do it. */
  async function drinkAndFinalize(roomId: bigint, potionId: bigint) {
    await (await grimoire.drink(roomId, potionId)).wait();
    const { effectHandle } = await grimoire.potionInfo(roomId, potionId);
    const dec = await fhevm.publicDecrypt([effectHandle]);
    await (
      await grimoire.connect(player).finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof)
    ).wait();
    const e = (await grimoire.potionInfo(roomId, potionId)).effect;
    return { size: e.size, gravity: e.gravity, speed: e.speed, backfire: e.backfire };
  }

  async function revealAndFinalize(roomId: bigint) {
    await (await grimoire.revealGrimoire(roomId)).wait();
    const handles = await grimoire.revealHandles(roomId);
    const dec = await fhevm.publicDecrypt([...handles]);
    await (await grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
    return { rows: (await grimoire.revealedGrimoire(roomId)).map(Number) };
  }

  /** The effect server/grimoire.js gives for given property sums, in the contract's shape. */
  function expectedEffect(sums: { size: number; gravity: number; speed: number; instability: number }) {
    const backfire = sums.instability >= game.UNSTABLE_AT;
    return backfire ? [0n, 0n, 0n, true] : [BigInt(sums.size), BigInt(sums.gravity), BigInt(sums.speed), false];
  }

  /** server/grimoire.js effectOf() applied to the property sums the contract released. */
  function jsEffect(e: { size: bigint; gravity: bigint; speed: bigint; backfire: boolean }) {
    if (e.backfire) return game.effectOf({ size: 0, gravity: 0, speed: 0, instability: game.UNSTABLE_AT });
    return game.effectOf({ size: Number(e.size), gravity: Number(e.gravity), speed: Number(e.speed), instability: 0 });
  }

  // ------------------------------------------------------------------ public rules

  describe("public rules", function () {
    it("mirrors server/grimoire.js constants", async function () {
      expect(await grimoire.INGREDIENT_COUNT()).to.eq(game.INGREDIENTS.length);
      expect(await grimoire.MIN_INGREDIENTS()).to.eq(game.MIN_INGREDIENTS);
      expect(await grimoire.MAX_INGREDIENTS()).to.eq(game.MAX_INGREDIENTS);
      expect(await grimoire.UNSTABLE_AT()).to.eq(game.UNSTABLE_AT);
      expect(await grimoire.RANGE()).to.eq(game.RANGE);
      expect(await grimoire.STONE_COUNT()).to.eq(game.STONE_SPOTS.length);
      expect(await grimoire.PROPERTY_COUNT()).to.eq(game.PROPERTIES.length);
      expect(await grimoire.MAX_CLUES()).to.eq(game.MAX_CLUES);
      expect(game.POTION_GOALS.map((g) => g.id)).to.deep.eq(["leap", "giant", "tiny"]);
      expect(game.STONE_SPOTS.map((s) => s.id)).to.deep.eq(Object.keys(STONE));
    });

    it("every built-in profile set is fair per the game's isFair(), and no two are the same multiset", async function () {
      const sets = game.profileSets();
      expect(sets.length).to.eq(Number(await grimoire.PROFILE_SET_COUNT()));
      for (const set of sets) expect(game.isFair(toTable(game, set))).to.eq(true);
      expect(new Set(sets.map((s) => [...s].sort((a, b) => a - b).join())).size).to.eq(sets.length);
    });

    it("goalMask() equals effectOf() -> reach() -> POTION_GOALS for every stable sum and backfire", async function () {
      const span = 3 * game.RANGE; // up to 3 ingredients in [-3, 3]
      const calls: Promise<void>[] = [];
      for (let size = -span; size <= span; size++)
        for (let gravity = -span; gravity <= span; gravity++)
          for (let speed = -span; speed <= span; speed++) {
            const fx = game.effectOf({ size, gravity, speed, instability: 0 });
            calls.push(
              grimoire.goalMask({ size, gravity, speed, backfire: false }).then((mask) => {
                expect(Number(mask), `sums ${size},${gravity},${speed}`).to.eq(jsGoalMask(game, fx));
              }),
            );
          }
      await Promise.all(calls);
      expect(await grimoire.goalMask({ size: -9, gravity: -9, speed: 9, backfire: true })).to.eq(0);
    });
  });

  // ------------------------------------------------------------------ createRoom

  describe("createRoom", function () {
    it("draws a permutation of one of the fair profile sets (bijection preserved)", async function () {
      const sets = game.profileSets().map((s) => [...s].sort((a, b) => a - b).join());
      const { rows } = await revealAndFinalize(await createRoom());
      expect(sets).to.include([...rows].sort((a, b) => a - b).join());
      expect(game.isFair(toTable(game, rows))).to.eq(true);
    });

    it("shuffles: over 30 rooms the draw is a real permutation of sets taken from all 32", async function () {
      // A no-op or partial shuffle, or a set index using only some of its 5 bits, fails here.
      this.timeout(600_000);
      const sets = game.profileSets();
      const sorted = sets.map((s) => [...s].sort((a, b) => a - b).join());
      // Under coverage the instrumented FHE calls are far slower and only the lines count: a few rooms,
      // permutation checks only (the statistics run in plain npm test)
      const coverage = !!process.env.SOLIDITY_COVERAGE;
      const ROOMS = coverage ? 4 : 30;
      const perms = new Set<string>();
      const indexBits = [new Set<number>(), new Set<number>(), new Set<number>(), new Set<number>(), new Set<number>()];
      const sources = Array.from({ length: 8 }, () => new Set<number>());
      let identities = 0;
      for (let r = 0; r < ROOMS; r++) {
        const { rows } = await revealAndFinalize(await createRoom());
        const index = sorted.indexOf([...rows].sort((a, b) => a - b).join());
        expect(index, `room ${r}: not a permutation of a profile set`).to.be.greaterThanOrEqual(0);
        indexBits.forEach((bits, b) => bits.add((index >> b) & 1));
        // Where each position's row sits in the set's catalogue order (first unused match on repeats)
        const left = [...sets[index]];
        const perm = rows.map((row) => {
          const at = left.indexOf(row);
          left[at] = -1;
          return at;
        });
        perm.forEach((from, pos) => sources[pos].add(from));
        perms.add(`${index}:${perm.join()}`);
        if (perm.every((from, pos) => from === pos)) identities++;
      }
      if (coverage) return;
      expect(identities, "rooms left in the set's catalogue order").to.be.lessThan(3);
      expect(perms.size, "distinct draws").to.be.greaterThan(ROOMS - 3);
      sources.forEach((from, pos) => expect(from.size, `position ${pos} draws from`).to.be.greaterThanOrEqual(4));
      indexBits.forEach((bits, b) => expect(bits.size, `set index bit ${b} never varies`).to.eq(2));
    });

    it("emits the 8 ciphertext handles as the room's commitment, nothing in clear", async function () {
      const tx = await grimoire.createRoom();
      const roomId = await grimoire.roomCount();
      const handles = await grimoire.revealHandles(roomId);
      expect(new Set(handles).size).to.eq(8);
      for (const h of handles) expect(h).to.not.eq(ethers.ZeroHash);
      await expect(tx)
        .to.emit(grimoire, "RoomCreated")
        .withArgs(roomId, host.address, [...handles]);
      const info = await grimoire.roomInfo(roomId);
      expect(info.host).to.eq(host.address);
      expect(info.state).to.eq(ROOM.Active);
      expect(info.potionCount).to.eq(0);
      expect(info.stonesOpened).to.eq(0);
      expect(info.won).to.eq(false);
    });

    it("stays inside the per-transaction HCU limits", async function () {
      const receipt = await (await grimoire.createRoom()).wait();
      const hcu = fhevm.computeTransactionHCU(receipt!);
      expect(hcu.globalHCU).to.be.lessThan(HCU_LIMIT);
      expect(hcu.maxHCUDepth).to.be.lessThan(HCU_DEPTH_LIMIT);
    });
  });

  // ------------------------------------------------------------------ brew / drink

  describe("brew + drink", function () {
    it("every 2- and 3-ingredient recipe gives exactly server/grimoire.js's sums and effect", async function () {
      this.timeout(600_000);
      const roomId = await createRoom();
      const recipes = game.allRecipes().map((r) => r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id)));
      const drunk: { ids: number[]; effect: Awaited<ReturnType<typeof drinkAndFinalize>> }[] = [];
      for (const ids of recipes) {
        const potionId = await brew(roomId, ids);
        drunk.push({ ids, effect: await drinkAndFinalize(roomId, potionId) });
      }
      const table = toTable(game, (await revealAndFinalize(roomId)).rows);

      let backfires = 0;
      for (const { ids, effect } of drunk) {
        const sums = sumOf(game, table, ids);
        expect([effect.size, effect.gravity, effect.speed, effect.backfire], `recipe ${ids}`).to.deep.eq(
          expectedEffect(sums),
        );
        expect(jsEffect(effect)).to.deep.eq(game.effectOf(sums));
        if (effect.backfire) backfires++;
      }
      // A fair table always has both outcomes (isFair: 10%..45% unstable).
      expect(backfires).to.be.greaterThan(0);
      expect(backfires).to.be.lessThan(drunk.length);
    });

    it("rejects invalid recipes: too few, too many, out-of-range id", async function () {
      const roomId = await createRoom();
      for (const ids of [[], [0], [0, 1, 2, 3], [0, 8], [9, 0, 1]])
        await expect(grimoire.brew(roomId, ids, NO_BREWER)).to.be.revertedWithCustomError(grimoire, "InvalidRecipe");
    });

    it("accepts repeated ingredients (repeats allowed, like the cauldron)", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [3, 3, 3]);
      expect((await grimoire.potionInfo(roomId, potionId)).state).to.eq(POTION.Brewed);
    });

    it("only the room's host may brew, drink or discard, even another room's host", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      const asPlayer = grimoire.connect(player);
      await expect(asPlayer.brew(roomId, [0, 1], NO_BREWER)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.drink(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.discard(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      // The player hosts a room of its own: that gives no right over the first one, nor the reverse
      const theirs = await createRoom(player);
      await expect(asPlayer.brew(roomId, [0, 1], NO_BREWER)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(grimoire.brew(theirs, [0, 1], NO_BREWER)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(grimoire.brew(99, [0, 1], NO_BREWER)).to.be.revertedWithCustomError(grimoire, "UnknownRoom");
    });

    it("rejects double drinking, drinking unknown or discarded potions", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await drinkAndFinalize(roomId, potionId);
      await expect(grimoire.drink(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
      await expect(grimoire.drink(roomId, 42)).to.be.revertedWithCustomError(grimoire, "WrongPotionState");

      const shattered = await brew(roomId, [2, 3]);
      await (await grimoire.discard(roomId, shattered)).wait();
      await expect(grimoire.drink(roomId, shattered)).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
      await expect(grimoire.discard(roomId, shattered)).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
    });

    it("finalizeDrink rejects tampered cleartexts, a bad proof, and a second finalize", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await expect(grimoire.finalizeDrink(roomId, potionId, "0x", "0x")).to.be.revertedWithCustomError(
        grimoire,
        "WrongPotionState",
      );
      await (await grimoire.drink(roomId, potionId)).wait();
      const { effectHandle } = await grimoire.potionInfo(roomId, potionId);
      const dec = await fhevm.publicDecrypt([effectHandle]);
      const real = BigInt(dec.abiEncodedClearValues);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint32"], [real ^ 1n]);
      // A forged value, a damaged or an empty proof fail inside Zama's KMS verifier contract, which
      // recovers the signers from the proof: the revert carries that contract's errors, not ours.
      // A forged value or proof recovers some other address than a KMS signer.
      await expect(grimoire.finalizeDrink(roomId, potionId, forged, dec.decryptionProof)).to.be.revertedWithCustomError(
        verifier(),
        "KMSInvalidSigner",
      );
      const badProof = dec.decryptionProof.slice(0, -2) + (dec.decryptionProof.endsWith("00") ? "01" : "00");
      await expect(
        grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, badProof),
      ).to.be.revertedWithCustomError(verifier(), "KMSInvalidSigner");
      await expect(
        grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, "0x"),
      ).to.be.revertedWithCustomError(verifier(), "EmptyDecryptionProof");

      await (await grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      await expect(
        grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof),
      ).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
    });
  });

  // ------------------------------------------------------------------ events

  describe("events", function () {
    it("every event carries the arguments the relay and the browser read", async function () {
      const roomId = await createRoom();
      const brewTx = await grimoire.brew(roomId, [4, 5, 4], NO_BREWER);
      const potionId = (await grimoire.roomInfo(roomId)).potionCount;
      const { sumsHandle } = await grimoire.potionInfo(roomId, potionId);
      await expect(brewTx).to.emit(grimoire, "PotionBrewed").withArgs(roomId, potionId, [4, 5, 4], sumsHandle);

      const drinkTx = await grimoire.drink(roomId, potionId);
      const { effectHandle } = await grimoire.potionInfo(roomId, potionId);
      expect(effectHandle).to.not.eq(ethers.ZeroHash);
      await expect(drinkTx).to.emit(grimoire, "DrinkRequested").withArgs(roomId, potionId, effectHandle);
      const dec = await fhevm.publicDecrypt([effectHandle]);
      const finalizeTx = await grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof);
      const e = (await grimoire.potionInfo(roomId, potionId)).effect;
      await expect(finalizeTx)
        .to.emit(grimoire, "PotionDrunk")
        .withArgs(roomId, potionId, e.size, e.gravity, e.speed, e.backfire);

      const shattered = await brew(roomId, [0, 1]);
      await expect(grimoire.discard(roomId, shattered))
        .to.emit(grimoire, "PotionDiscarded")
        .withArgs(roomId, shattered);

      const handles = [...(await grimoire.revealHandles(roomId))];
      await expect(grimoire.revealGrimoire(roomId)).to.emit(grimoire, "RevealRequested").withArgs(roomId, handles);
      const rev = await fhevm.publicDecrypt(handles);
      const [table] = ethers.AbiCoder.defaultAbiCoder().decode(["uint32[8]"], rev.abiEncodedClearValues);
      await expect(grimoire.finalizeReveal(roomId, rev.abiEncodedClearValues, rev.decryptionProof))
        .to.emit(grimoire, "GrimoireRevealed")
        .withArgs(roomId, [...table]);
      expect((await grimoire.revealedGrimoire(roomId)).map(Number)).to.deep.eq([...table].map(Number));
      // The released effect is the table's sums for that recipe
      const sums = sumOf(game, toTable(game, [...table].map(Number)), [4, 5, 4]);
      expect([e.size, e.gravity, e.speed, e.backfire]).to.deep.eq(expectedEffect(sums));
    });
  });

  // ------------------------------------------------------------------ stones

  describe("stones and victory", function () {
    /** Brew and drink recipes until each stone has a potion that opens it per the game's rule. */
    async function openers(roomId: bigint) {
      const found: (bigint | undefined)[] = [undefined, undefined, undefined];
      const shut: { potionId: bigint; stone: number }[] = [];
      const goals = game.STONE_SPOTS.map(({ id }) => game.POTION_GOALS.find((g) => g.id === game.STONE_RULE[id])!);
      const recipes = game.allRecipes().map((r) => r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id)));
      for (const ids of recipes) {
        if (found.every((p) => p !== undefined)) break;
        const potionId = await brew(roomId, ids);
        const effect = await drinkAndFinalize(roomId, potionId);
        goals.forEach((goal, stone) => {
          const opens = !effect.backfire && goal.passes(game.reach(jsEffect(effect)));
          if (opens) found[stone] ??= potionId;
          else shut.push({ potionId, stone });
        });
        for (let stone = 0; stone < 3; stone++) {
          const opens = !effect.backfire && goals[stone].passes(game.reach(jsEffect(effect)));
          expect(await grimoire.opensStone(roomId, potionId, stone), `potion ${potionId} stone ${stone}`).to.eq(opens);
        }
      }
      expect(
        found.every((p) => p !== undefined),
        "a fair table opens every stone",
      ).to.eq(true);
      return { found: found as bigint[], shut };
    }

    it("openStone records a stone only for a drunk potion whose stored effect opens it, and the third wins", async function () {
      this.timeout(600_000);
      const roomId = await createRoom();
      const { found, shut } = await openers(roomId);

      const undrunk = await brew(roomId, [0, 1]);
      await expect(grimoire.openStone(roomId, undrunk, 0))
        .to.be.revertedWithCustomError(grimoire, "WrongPotionState")
        .withArgs(POTION.Brewed);
      expect(await grimoire.opensStone(roomId, undrunk, 0)).to.eq(false);
      await expect(grimoire.openStone(roomId, found[0], 3)).to.be.revertedWithCustomError(grimoire, "InvalidStone");
      await expect(grimoire.opensStone(roomId, found[0], 3)).to.be.revertedWithCustomError(grimoire, "InvalidStone");
      if (shut.length)
        await expect(grimoire.openStone(roomId, shut[0].potionId, shut[0].stone)).to.be.revertedWithCustomError(
          grimoire,
          "StoneStaysShut",
        );
      await expect(grimoire.connect(player).openStone(roomId, found[0], 0)).to.be.revertedWithCustomError(
        grimoire,
        "NotHost",
      );

      for (let stone = 0; stone < 3; stone++) {
        const tx = grimoire.openStone(roomId, found[stone], stone);
        await expect(tx).to.emit(grimoire, "StoneOpened").withArgs(roomId, stone, found[stone]);
        if (stone < 2) await expect(tx).to.not.emit(grimoire, "RoomWon");
        else await expect(tx).to.emit(grimoire, "RoomWon").withArgs(roomId);
        const info = await grimoire.roomInfo(roomId);
        expect(info.stonesOpened).to.eq((1 << (stone + 1)) - 1);
        expect(info.won).to.eq(stone === 2);
      }
      await expect(grimoire.openStone(roomId, found[0], 0)).to.be.revertedWithCustomError(grimoire, "StoneAlreadyOpen");

      await revealAndFinalize(roomId);
      await expect(grimoire.openStone(roomId, found[0], 0))
        .to.be.revertedWithCustomError(grimoire, "WrongRoomState")
        .withArgs(ROOM.Revealed);
    });
  });

  // ------------------------------------------------------------------ confidentiality

  describe("confidentiality", function () {
    it("nobody, host included, can decrypt the table or a potion during the round", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1, 2]);
      const handles = await grimoire.revealHandles(roomId);
      const { sumsHandle } = await grimoire.potionInfo(roomId, potionId);

      for (const who of [host, player]) {
        for (const h of handles)
          await expect(fhevm.userDecryptEuint(FhevmType.euint32, h, address, who)).to.be.rejected;
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, sumsHandle, address, who)).to.be.rejected;
      }
      // Not publicly decryptable either, so the relayer refuses them.
      await expect(fhevm.publicDecrypt([...handles])).to.be.rejected;
      await expect(fhevm.publicDecrypt([sumsHandle])).to.be.rejected;
    });

    it("drinking releases only the potion's effect handle, never the table or the instability sum", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1, 2]);
      await (await grimoire.drink(roomId, potionId)).wait();
      const { effectHandle, sumsHandle } = await grimoire.potionInfo(roomId, potionId);
      const packed = await fhevm.publicDecryptEuint(FhevmType.euint32, effectHandle);
      // Released bits: size, gravity, speed (bits 0-14), or the backfire bit alone.
      const backfireBit = await grimoire.BACKFIRE_BIT();
      if ((packed & backfireBit) !== 0n) expect(packed).to.eq(backfireBit);
      else expect(packed >> 15n).to.eq(0n);
      await expect(fhevm.publicDecrypt([sumsHandle])).to.be.rejected;
      await expect(fhevm.publicDecrypt([...(await grimoire.revealHandles(roomId))])).to.be.rejected;
    });

    it("no event before the reveal carries a table row: only ids, recipes, handles and effects", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [4, 5]);
      await brew(roomId, [0, 1, 2]);
      await drinkAndFinalize(roomId, potionId);
      const { rows } = await revealAndFinalize(roomId);
      const logs = await grimoire.queryFilter("*" as never);
      const names = logs.map((l) => grimoire.interface.parseLog(l)!.name);
      expect(names).to.deep.eq([
        "RoomCreated",
        "PotionBrewed",
        "PotionBrewed",
        "DrinkRequested",
        "PublicDecryptionVerified",
        "PotionDrunk",
        "RevealRequested",
        "PublicDecryptionVerified",
        "GrimoireRevealed",
      ]);
      const secret = new Set(rows.map(BigInt));
      const numbers = (v: unknown): bigint[] =>
        typeof v === "bigint" ? [v] : Array.isArray(v) ? v.flatMap(numbers) : [];
      for (const log of logs) {
        const parsed = grimoire.interface.parseLog(log)!;
        if (parsed.name === "RevealRequested") break; // the reveal publishes the table, by design
        for (const n of numbers([...parsed.args])) expect(secret.has(n), `${parsed.name} leaks ${n}`).to.eq(false);
      }
      const brewed = grimoire.interface.parseLog(logs[1])!;
      expect(brewed.args.ingredientIds.map(Number)).to.deep.eq([4, 5]);
      expect(brewed.args.sumsHandle).to.eq((await grimoire.potionInfo(roomId, potionId)).sumsHandle);
    });
  });

  // ------------------------------------------------------------------ reveal

  describe("revealGrimoire", function () {
    it("only the host may reveal before REVEAL_TIMEOUT; anyone from that second on", async function () {
      const roomId = await createRoom();
      await expect(grimoire.connect(player).revealGrimoire(roomId)).to.be.revertedWithCustomError(
        grimoire,
        "RevealTooEarly",
      );
      const { createdAt } = await grimoire.roomInfo(roomId);
      const deadline = Number(createdAt + (await grimoire.REVEAL_TIMEOUT()));
      await time.setNextBlockTimestamp(deadline - 1);
      await expect(grimoire.connect(player).revealGrimoire(roomId)).to.be.revertedWithCustomError(
        grimoire,
        "RevealTooEarly",
      );
      await time.setNextBlockTimestamp(deadline);
      await (await grimoire.connect(player).revealGrimoire(roomId)).wait();
      expect((await grimoire.roomInfo(roomId)).state).to.eq(ROOM.Revealing);
    });

    it("closes the round: no brew, sealClue, drink, discard or second reveal once revealing or revealed", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await (await grimoire.revealGrimoire(roomId)).wait();
      for (const call of [
        () => grimoire.brew(roomId, [0, 1], NO_BREWER),
        () => grimoire.sealClue(roomId, player.address),
        () => grimoire.drink(roomId, potionId),
        () => grimoire.discard(roomId, potionId),
        () => grimoire.revealGrimoire(roomId),
      ])
        await expect(call()).to.be.revertedWithCustomError(grimoire, "WrongRoomState").withArgs(ROOM.Revealing);

      const dec = await fhevm.publicDecrypt([...(await grimoire.revealHandles(roomId))]);
      await (await grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      for (const call of [
        () => grimoire.brew(roomId, [0, 1], NO_BREWER),
        () => grimoire.sealClue(roomId, player.address),
        () => grimoire.drink(roomId, potionId),
        () => grimoire.discard(roomId, potionId),
        () => grimoire.revealGrimoire(roomId),
      ])
        await expect(call()).to.be.revertedWithCustomError(grimoire, "WrongRoomState").withArgs(ROOM.Revealed);
      await expect(grimoire.revealGrimoire(99)).to.be.revertedWithCustomError(grimoire, "UnknownRoom");
    });

    it("a drink already public may still be finalized after the reveal", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await (await grimoire.drink(roomId, potionId)).wait();
      const dec = await fhevm.publicDecrypt([(await grimoire.potionInfo(roomId, potionId)).effectHandle]);
      const { rows } = await revealAndFinalize(roomId);
      await (await grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      const e = (await grimoire.potionInfo(roomId, potionId)).effect;
      const sums = sumOf(game, toTable(game, rows), [0, 1]);
      expect([e.size, e.gravity, e.speed, e.backfire]).to.deep.eq(expectedEffect(sums));
    });

    it("finalizeReveal rejects premature calls and a forged table", async function () {
      const roomId = await createRoom();
      await expect(grimoire.finalizeReveal(roomId, "0x", "0x"))
        .to.be.revertedWithCustomError(grimoire, "WrongRoomState")
        .withArgs(ROOM.Active);
      await (await grimoire.revealGrimoire(roomId)).wait();
      const dec = await fhevm.publicDecrypt([...(await grimoire.revealHandles(roomId))]);
      const coder = ethers.AbiCoder.defaultAbiCoder();
      const [table] = coder.decode(["uint32[8]"], dec.abiEncodedClearValues);
      const swapped = coder.encode(["uint32[8]"], [[table[1], table[0], ...table.slice(2)]]);
      const flipped = coder.encode(["uint32[8]"], [[table[0] ^ 1n, ...table.slice(1)]]);
      // Rejected inside Zama's KMS verifier contract (its errors, not ours)
      for (const forged of [swapped, flipped])
        await expect(grimoire.finalizeReveal(roomId, forged, dec.decryptionProof)).to.be.revertedWithCustomError(
          verifier(),
          "KMSInvalidSigner",
        );
      await (await grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      expect((await grimoire.roomInfo(roomId)).state).to.eq(ROOM.Revealed);
      await expect(grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof))
        .to.be.revertedWithCustomError(grimoire, "WrongRoomState")
        .withArgs(ROOM.Revealed);
    });
  });

  // ------------------------------------------------------------------ tasting note

  describe("tasting note (per-player private decryption)", function () {
    it("the brewer alone decrypts its potion's note, and it tells whether the potion backfires", async function () {
      this.timeout(300_000);
      const roomId = await createRoom();
      // Cover every ingredient with both 2- and 3-ingredient recipes; on any fair table
      // (isFair: 10%..45% unstable), at least one [i,i,i] has instability <= 0 and one >= 3.
      const recipes = [[0, 1], [2, 3], [4, 5], [6, 7], ...Array.from({ length: 8 }, (_, i) => [i, i, i])];
      const seen = new Set<boolean>();
      for (const ids of recipes) {
        const tx = await grimoire.brew(roomId, ids, player.address);
        const potionId = (await grimoire.roomInfo(roomId)).potionCount;
        const { brewer, noteHandle } = await grimoire.tastingNote(roomId, potionId);
        expect(brewer).to.eq(player.address);
        expect(noteHandle).to.not.eq(ethers.ZeroHash);
        await expect(tx).to.emit(grimoire, "TastingNoteSealed").withArgs(roomId, potionId, player.address, noteHandle);

        const unstable = await fhevm.userDecryptEbool(noteHandle, address, player);
        const effect = await drinkAndFinalize(roomId, potionId);
        expect(unstable, `recipe ${ids}`).to.eq(effect.backfire);
        seen.add(unstable);
      }
      expect([...seen].sort()).to.deep.eq([false, true]);
    });

    it("no other address can decrypt the note: not the host, not another player, not the public", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1, 2], player.address);
      const { noteHandle } = await grimoire.tastingNote(roomId, potionId);

      for (const who of [host, stranger]) await expect(fhevm.userDecryptEbool(noteHandle, address, who)).to.be.rejected;
      await expect(fhevm.publicDecrypt([noteHandle])).to.be.rejected;
      // The brewer's grant covers the note only, never the sums it was derived from
      const { sumsHandle } = await grimoire.potionInfo(roomId, potionId);
      await expect(fhevm.userDecryptEuint(FhevmType.euint32, sumsHandle, address, player)).to.be.rejected;

      // Drinking and the end-of-round reveal publish the effect and the table, never the note
      await drinkAndFinalize(roomId, potionId);
      await revealAndFinalize(roomId);
      for (const who of [host, stranger]) await expect(fhevm.userDecryptEbool(noteHandle, address, who)).to.be.rejected;
      await expect(fhevm.publicDecrypt([noteHandle])).to.be.rejected;
      expect(typeof (await fhevm.userDecryptEbool(noteHandle, address, player))).to.eq("boolean");
    });

    it("each brewer gets its own note: one player cannot read another's", async function () {
      const roomId = await createRoom();
      const mine = await brew(roomId, [0, 1], player.address);
      const theirs = await brew(roomId, [2, 3], stranger.address);
      const myNote = (await grimoire.tastingNote(roomId, mine)).noteHandle;
      const theirNote = (await grimoire.tastingNote(roomId, theirs)).noteHandle;
      await expect(fhevm.userDecryptEbool(theirNote, address, player)).to.be.rejected;
      await expect(fhevm.userDecryptEbool(myNote, address, stranger)).to.be.rejected;
      expect(typeof (await fhevm.userDecryptEbool(myNote, address, player))).to.eq("boolean");
      expect(typeof (await fhevm.userDecryptEbool(theirNote, address, stranger))).to.eq("boolean");
    });

    it("a potion brewed without a brewer (a bot's) has no note and grants nothing", async function () {
      const roomId = await createRoom();
      const tx = await grimoire.brew(roomId, [0, 1], NO_BREWER);
      const potionId = (await grimoire.roomInfo(roomId)).potionCount;
      await expect(tx).to.not.emit(grimoire, "TastingNoteSealed");
      const { brewer, noteHandle } = await grimoire.tastingNote(roomId, potionId);
      expect(brewer).to.eq(ethers.ZeroAddress);
      expect(noteHandle).to.eq(ethers.ZeroHash);
    });
  });

  // ------------------------------------------------------------------ private clue

  describe("private clue (one fact of the table per player)", function () {
    /** sealClue for `who`, then what clueOf() says of it. */
    async function sealClue(roomId: bigint, who: HardhatEthersSigner) {
      const tx = await grimoire.sealClue(roomId, who.address);
      await tx.wait();
      const { isSealed, ingredient, property, clueHandle } = await grimoire.clueOf(roomId, who.address);
      return { tx, isSealed, ingredient, property, clueHandle };
    }

    it("clueSubject() is the game's clueSubject(): 8 different ingredients per room, for any room", async function () {
      for (const roomId of [1n, 2n, 7n, 31n, 32n, 33n, 1000003n, 2n ** 200n]) {
        const ingredients = new Set<bigint>();
        for (let index = 0; index < game.MAX_CLUES; index++) {
          const [ingredient, property] = await grimoire.clueSubject(roomId, index);
          const js = game.clueSubject(roomId, index);
          expect(game.INGREDIENTS[Number(ingredient)].id, `room ${roomId} clue ${index}`).to.eq(js.ingredient);
          expect(game.PROPERTIES[Number(property)]).to.eq(js.property);
          ingredients.add(ingredient);
        }
        expect(ingredients.size).to.eq(game.MAX_CLUES);
      }
    });

    it("each player decrypts its own clue, and it is that field of the revealed table", async function () {
      this.timeout(300_000);
      const roomId = await createRoom();
      const players = (await ethers.getSigners()).slice(1, 1 + game.MAX_CLUES);
      const clues: { ingredient: number; property: number; value: number }[] = [];
      for (const [index, who] of players.entries()) {
        const { tx, isSealed, ingredient, property, clueHandle } = await sealClue(roomId, who);
        expect(isSealed).to.eq(true);
        expect([ingredient, property]).to.deep.eq([...(await grimoire.clueSubject(roomId, index))]);
        await expect(tx)
          .to.emit(grimoire, "ClueSealed")
          .withArgs(roomId, who.address, index, ingredient, property, clueHandle);
        const field = await fhevm.userDecryptEuint(FhevmType.euint32, clueHandle, address, who);
        clues.push({ ingredient: Number(ingredient), property: Number(property), value: Number(field) - game.RANGE });
        expect(await grimoire.clueCount(roomId)).to.eq(index + 1);
      }
      // Every clue is about a different ingredient, and tells the truth about the table
      expect(new Set(clues.map((c) => c.ingredient)).size).to.eq(game.MAX_CLUES);
      const { rows } = await revealAndFinalize(roomId);
      for (const c of clues) expect(c.value).to.eq(unpack(game, rows[c.ingredient])[game.PROPERTIES[c.property]]);
    });

    it("no other address can decrypt a clue: not the host, not another player, not the public", async function () {
      const roomId = await createRoom();
      const mine = (await sealClue(roomId, player)).clueHandle;
      const theirs = (await sealClue(roomId, stranger)).clueHandle;
      expect(mine).to.not.eq(theirs);

      const refused = async () => {
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, mine, address, host)).to.be.rejected;
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, mine, address, stranger)).to.be.rejected;
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, theirs, address, player)).to.be.rejected;
        await expect(fhevm.publicDecrypt([mine])).to.be.rejected;
      };
      await refused();
      // The grant covers that one field, never the table row it was cut from
      for (const row of await grimoire.revealHandles(roomId))
        await expect(fhevm.userDecryptEuint(FhevmType.euint32, row, address, player)).to.be.rejected;

      // The end-of-round reveal publishes the table, never the clue handles
      await revealAndFinalize(roomId);
      await refused();
      expect(typeof (await fhevm.userDecryptEuint(FhevmType.euint32, mine, address, player))).to.eq("bigint");
    });

    it("one clue per player and MAX_CLUES per room, sealed by the host of an active room only", async function () {
      const roomId = await createRoom();
      expect(await grimoire.clueCount(roomId)).to.eq(0);
      expect([...(await grimoire.clueOf(roomId, player.address))]).to.deep.eq([false, 0n, 0n, ethers.ZeroHash]);

      await expect(grimoire.sealClue(roomId, ethers.ZeroAddress)).to.be.revertedWithCustomError(
        grimoire,
        "InvalidPlayer",
      );
      await expect(grimoire.connect(player).sealClue(roomId, player.address)).to.be.revertedWithCustomError(
        grimoire,
        "NotHost",
      );
      await expect(grimoire.sealClue(99, player.address)).to.be.revertedWithCustomError(grimoire, "UnknownRoom");

      const players = (await ethers.getSigners()).slice(1, 2 + game.MAX_CLUES);
      for (const who of players.slice(0, game.MAX_CLUES)) await sealClue(roomId, who);
      await expect(grimoire.sealClue(roomId, player.address)).to.be.revertedWithCustomError(
        grimoire,
        "ClueAlreadySealed",
      );
      await expect(grimoire.sealClue(roomId, players[game.MAX_CLUES].address)).to.be.revertedWithCustomError(
        grimoire,
        "NoClueLeft",
      );
      expect(await grimoire.clueCount(roomId)).to.eq(game.MAX_CLUES);

      // A clue of one room says nothing in another, and none is sealed once the round is over
      const other = await createRoom();
      expect((await grimoire.clueOf(other, player.address)).isSealed).to.eq(false);
      await revealAndFinalize(other);
      await expect(grimoire.sealClue(other, player.address))
        .to.be.revertedWithCustomError(grimoire, "WrongRoomState")
        .withArgs(ROOM.Revealed);
    });
  });

  // ------------------------------------------------------------------ gas

  describe("gas benchmark", function () {
    it("prints gas and HCU per call", async function () {
      this.timeout(300_000);
      const rows: { call: string; gas: bigint; hcu: number; depth: number }[] = [];
      const record = async (call: string, tx: Promise<{ wait(): Promise<unknown> }>) => {
        const receipt = (await (await tx).wait()) as Parameters<typeof fhevm.computeTransactionHCU>[0];
        const hcu = fhevm.computeTransactionHCU(receipt);
        rows.push({ call, gas: receipt.gasUsed, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth });
      };

      await record("createRoom", grimoire.createRoom());
      const roomId = await grimoire.roomCount();
      await record("brew (2 ingredients)", grimoire.brew(roomId, [0, 1], NO_BREWER));
      await record("brew (3 ingredients)", grimoire.brew(roomId, [2, 3, 4], NO_BREWER));
      await record("brew (3 + tasting note)", grimoire.brew(roomId, [2, 3, 4], player.address));
      await record("sealClue", grimoire.sealClue(roomId, player.address));
      await record("drink", grimoire.drink(roomId, 2n));
      const dec = await fhevm.publicDecrypt([(await grimoire.potionInfo(roomId, 2n)).effectHandle]);
      await record("finalizeDrink", grimoire.finalizeDrink(roomId, 2n, dec.abiEncodedClearValues, dec.decryptionProof));
      await record("revealGrimoire", grimoire.revealGrimoire(roomId));
      const rev = await fhevm.publicDecrypt([...(await grimoire.revealHandles(roomId))]);
      await record("finalizeReveal", grimoire.finalizeReveal(roomId, rev.abiEncodedClearValues, rev.decryptionProof));

      const seen = new Set<string>();
      const table = rows.filter((r) => !seen.has(r.call) && seen.add(r.call));
      console.log("\n    call                     gas        HCU (global / depth)");
      for (const r of table)
        console.log(
          `    ${r.call.padEnd(24)} ${r.gas.toString().padStart(9)}  ${r.hcu.toLocaleString("en-US").padStart(10)} / ${r.depth.toLocaleString("en-US")}`,
        );
      for (const r of table) {
        expect(r.hcu).to.be.lessThan(HCU_LIMIT);
        expect(r.depth).to.be.lessThan(HCU_DEPTH_LIMIT);
      }
    });
  });
});
