import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { BlindBrewGrimoire, BlindBrewGrimoire__factory } from "../types";
import { Game, jsGoalMask, loadGame, sumOf, toTable } from "./helpers/game";

// Indexes shared with the game: ingredients in server/grimoire.js INGREDIENTS order, goals in
// shared/level.js POTION_GOALS order, stones in STONE_SPOTS order.
const STONE = { island: 0, ledge: 1, burrow: 2 };
const POTION = { None: 0n, Brewed: 1n, Drinking: 2n, Drunk: 3n, Discarded: 4n };
const ROOM = { None: 0n, Active: 1n, Revealing: 2n, Revealed: 3n };
const HCU_LIMIT = 20_000_000;
const HCU_DEPTH_LIMIT = 5_000_000;

describe("BlindBrewGrimoire", function () {
  let game: Game;
  let host: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let grimoire: BlindBrewGrimoire;
  let address: string;
  /** The level's real lock map (server/grimoire.js STONE_LOCKS) as goal indexes per stone. */
  let levelLocks: number[];

  before(async function () {
    if (!fhevm.isMock) {
      console.warn("This suite runs on the FHEVM mock only (npx hardhat test)");
      this.skip();
    }
    game = await loadGame();
    [host, player] = await ethers.getSigners();
    const goalIndex = new Map(game.POTION_GOALS.map((g, i) => [g.id, i]));
    levelLocks = game.STONE_SPOTS.map(({ id }) => goalIndex.get(game.STONE_LOCKS[id])!);
  });

  beforeEach(async function () {
    const factory = (await ethers.getContractFactory("BlindBrewGrimoire")) as BlindBrewGrimoire__factory;
    grimoire = await factory.deploy();
    address = await grimoire.getAddress();
  });

  async function createRoom(locks = levelLocks, from = host): Promise<bigint> {
    const input = fhevm.createEncryptedInput(address, from.address);
    for (const l of locks) input.add8(l);
    const enc = await input.encrypt();
    await (
      await grimoire.connect(from).createRoom([enc.handles[0], enc.handles[1], enc.handles[2]], enc.inputProof)
    ).wait();
    return grimoire.roomCount();
  }

  async function brew(roomId: bigint, ids: number[]): Promise<bigint> {
    await (await grimoire.brew(roomId, ids)).wait();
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
    const { table, locks } = await grimoire.revealedGrimoire(roomId);
    return { rows: table.map(Number), locks: locks.map(Number) };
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
      expect(await grimoire.GOAL_COUNT()).to.eq(game.POTION_GOALS.length);
      expect(game.POTION_GOALS.map((g) => g.id)).to.deep.eq(["leap", "giant", "tiny"]);
      expect(game.STONE_SPOTS.map((s) => s.id)).to.deep.eq(Object.keys(STONE));
    });

    it("every built-in profile set is fair per server/grimoire.js isFair()", function () {
      for (const set of game.profileSets()) expect(game.isFair(toTable(game, set))).to.eq(true);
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
    it("draws a permutation of one fair profile set (bijection preserved)", async function () {
      const sets = game.profileSets().map((s) => [...s].sort((a, b) => a - b).join());
      const roomId = await createRoom();
      const { rows, locks } = await revealAndFinalize(roomId);
      expect(sets).to.include([...rows].sort((a, b) => a - b).join());
      expect(game.isFair(toTable(game, rows))).to.eq(true);
      expect(locks).to.deep.eq(levelLocks);
    });

    it("different rooms get different encrypted draws", async function () {
      const draws = new Set<string>();
      for (let i = 0; i < 3; i++) draws.add((await revealAndFinalize(await createRoom())).rows.join());
      expect(draws.size).to.be.greaterThan(1);
    });

    it("emits the 11 ciphertext handles as the room commitment, nothing in clear", async function () {
      const roomId = await createRoom();
      const handles = await grimoire.revealHandles(roomId);
      expect(new Set(handles).size).to.eq(11);
      for (const h of handles) expect(h).to.not.eq(ethers.ZeroHash);
      // One publicDecrypt request may carry at most 2048 bits: 8 x euint32 + 3 x euint8 = 280.
      expect(8 * 32 + 3 * 8).to.be.at.most(2048);
      const info = await grimoire.roomInfo(roomId);
      expect(info.host).to.eq(host.address);
      expect(info.state).to.eq(ROOM.Active);
    });

    it("stays inside the per-transaction HCU limits", async function () {
      const input = fhevm.createEncryptedInput(address, host.address);
      levelLocks.forEach((l) => input.add8(l));
      const enc = await input.encrypt();
      const receipt = await (
        await grimoire.createRoom([enc.handles[0], enc.handles[1], enc.handles[2]], enc.inputProof)
      ).wait();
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
        await expect(grimoire.brew(roomId, ids)).to.be.revertedWithCustomError(grimoire, "InvalidRecipe");
    });

    it("accepts repeated ingredients (repeats allowed, like the cauldron)", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [3, 3, 3]);
      expect((await grimoire.potionInfo(roomId, potionId)).state).to.eq(POTION.Brewed);
    });

    it("only the host may brew, drink, discard or ask", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      const asPlayer = grimoire.connect(player);
      await expect(asPlayer.brew(roomId, [0, 1])).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.drink(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.discard(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.askStone(roomId, potionId, 0)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(grimoire.brew(99, [0, 1])).to.be.revertedWithCustomError(grimoire, "UnknownRoom");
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
      await expect(grimoire.finalizeDrink(roomId, potionId, forged, dec.decryptionProof)).to.be.reverted;
      const badProof = dec.decryptionProof.slice(0, -2) + (dec.decryptionProof.endsWith("00") ? "01" : "00");
      await expect(grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, badProof)).to.be.reverted;
      await expect(grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, "0x")).to.be.reverted;

      await (await grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      await expect(
        grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof),
      ).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
    });
  });

  // ------------------------------------------------------------------ confidentiality

  describe("confidentiality", function () {
    it("nobody, host included, can decrypt the table, the locks or a potion during the round", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1, 2]);
      const handles = await grimoire.revealHandles(roomId);
      const { sumsHandle } = await grimoire.potionInfo(roomId, potionId);

      for (const who of [host, player]) {
        for (const h of handles.slice(0, 8))
          await expect(fhevm.userDecryptEuint(FhevmType.euint32, h, address, who)).to.be.rejected;
        for (const h of handles.slice(8))
          await expect(fhevm.userDecryptEuint(FhevmType.euint8, h, address, who)).to.be.rejected;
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

    it("events carry handles and public data only", async function () {
      const roomId = await createRoom();
      const tx = await grimoire.brew(roomId, [4, 5]);
      const receipt = await tx.wait();
      const log = grimoire.interface.parseLog(receipt!.logs.find((l) => l.address === address)!)!;
      expect(log.name).to.eq("PotionBrewed");
      expect(log.args.ingredientIds.map(Number)).to.deep.eq([4, 5]);
      expect(log.args.sumsHandle).to.eq((await grimoire.potionInfo(roomId, 1)).sumsHandle);
    });
  });

  // ------------------------------------------------------------------ stones

  describe("askStone (sealed yes/no)", function () {
    it("answers exactly server/grimoire.js unlocks() for every drunk potion and stone", async function () {
      this.timeout(300_000);
      const roomId = await createRoom();
      const recipes = game.allRecipes();
      let yes = 0;
      for (const r of recipes) {
        const ids = r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id));
        const potionId = await brew(roomId, ids);
        const effect = await drinkAndFinalize(roomId, potionId);
        const fx = jsEffect(effect);
        for (const [spot, stone] of Object.entries(STONE)) {
          await (await grimoire.askStone(roomId, potionId, stone)).wait();
          const questionId = (await grimoire.roomInfo(roomId)).questionCount;
          let q = await grimoire.questionInfo(roomId, questionId);
          if (q.state === 1n) {
            const dec = await fhevm.publicDecrypt([q.answerHandle]);
            await (
              await grimoire.finalizeStone(roomId, questionId, dec.abiEncodedClearValues, dec.decryptionProof)
            ).wait();
            q = await grimoire.questionInfo(roomId, questionId);
          }
          expect(q.state).to.eq(2n);
          const goal = game.POTION_GOALS.find((g) => g.id === game.STONE_LOCKS[spot])!;
          const expected = !fx.backfire && goal.passes(game.reach(fx));
          expect(q.opens, `${spot} with ${JSON.stringify(fx)}`).to.eq(expected);
          if (q.opens) yes++;
        }
      }
      expect(yes).to.be.greaterThan(0);
    });

    it("answers no without any decryption when the effect reaches no goal", async function () {
      const roomId = await createRoom();
      // Find a potion reaching no goal (a backfire always qualifies) among the first recipes.
      for (let a = 0; a < 8; a++) {
        const potionId = await brew(roomId, [a, a]);
        const effect = await drinkAndFinalize(roomId, potionId);
        if ((await grimoire.goalMask(effect)) !== 0n) continue;
        await expect(grimoire.askStone(roomId, potionId, STONE.island))
          .to.emit(grimoire, "StoneAnswered")
          .withArgs(roomId, 1, potionId, STONE.island, false);
        return;
      }
      this.skip();
    });

    it("rejects undrunk potions, invalid stones, and forged answers", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await expect(grimoire.askStone(roomId, potionId, 0)).to.be.revertedWithCustomError(grimoire, "WrongPotionState");
      await drinkAndFinalize(roomId, potionId);
      await expect(grimoire.askStone(roomId, potionId, 3)).to.be.revertedWithCustomError(grimoire, "InvalidStone");
      await expect(grimoire.finalizeStone(roomId, 7, "0x", "0x")).to.be.revertedWithCustomError(
        grimoire,
        "WrongQuestionState",
      );
    });

    it("finalizeStone rejects a flipped answer", async function () {
      this.timeout(300_000);
      // A fair table has a stable recipe for every goal, so some recipe reaches one (goalMask != 0)
      // and asking about it leaves a pending question to finalize.
      const roomId = await createRoom([2, 2, 2]);
      for (const r of game.allRecipes()) {
        const potionId = await brew(
          roomId,
          r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id)),
        );
        const effect = await drinkAndFinalize(roomId, potionId);
        if ((await grimoire.goalMask(effect)) === 0n) continue;
        await (await grimoire.askStone(roomId, potionId, 0)).wait();
        const questionId = (await grimoire.roomInfo(roomId)).questionCount;
        const q = await grimoire.questionInfo(roomId, questionId);
        const dec = await fhevm.publicDecrypt([q.answerHandle]);
        const flipped = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [BigInt(dec.abiEncodedClearValues) === 0n]);
        await expect(grimoire.finalizeStone(roomId, questionId, flipped, dec.decryptionProof)).to.be.reverted;
        await (await grimoire.finalizeStone(roomId, questionId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
        return;
      }
      throw new Error("no potion reached any goal");
    });
  });

  // ------------------------------------------------------------------ reveal

  describe("revealGrimoire", function () {
    it("only the host may reveal early; anyone after REVEAL_TIMEOUT", async function () {
      const roomId = await createRoom();
      await expect(grimoire.connect(player).revealGrimoire(roomId)).to.be.revertedWithCustomError(
        grimoire,
        "RevealTooEarly",
      );
      await time.increase(Number(await grimoire.REVEAL_TIMEOUT()));
      await (await grimoire.connect(player).revealGrimoire(roomId)).wait();
      expect((await grimoire.roomInfo(roomId)).state).to.eq(ROOM.Revealing);
    });

    it("closes the round: no brew, drink, ask or second reveal afterwards", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await revealAndFinalize(roomId);
      await expect(grimoire.brew(roomId, [0, 1])).to.be.revertedWithCustomError(grimoire, "RoomNotActive");
      await expect(grimoire.drink(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "RoomNotActive");
      await expect(grimoire.askStone(roomId, potionId, 0)).to.be.revertedWithCustomError(grimoire, "RoomNotActive");
      await expect(grimoire.revealGrimoire(roomId)).to.be.revertedWithCustomError(grimoire, "RoomNotActive");
      await expect(grimoire.revealGrimoire(99)).to.be.revertedWithCustomError(grimoire, "RoomNotActive");
    });

    it("finalizeReveal rejects premature calls and a forged table", async function () {
      const roomId = await createRoom();
      await expect(grimoire.finalizeReveal(roomId, "0x", "0x")).to.be.revertedWithCustomError(grimoire, "NotRevealing");
      await (await grimoire.revealGrimoire(roomId)).wait();
      const dec = await fhevm.publicDecrypt([...(await grimoire.revealHandles(roomId))]);
      const coder = ethers.AbiCoder.defaultAbiCoder();
      const [table, locks] = coder.decode(["uint32[8]", "uint8[3]"], dec.abiEncodedClearValues);
      const forgedLocks = coder.encode(["uint32[8]", "uint8[3]"], [table, [locks[1], locks[0], locks[2]]]);
      const forgedTable = coder.encode(["uint32[8]", "uint8[3]"], [[table[0] ^ 1n, ...table.slice(1)], locks]);
      await expect(grimoire.finalizeReveal(roomId, forgedTable, dec.decryptionProof)).to.be.reverted;
      await expect(grimoire.finalizeReveal(roomId, forgedLocks, dec.decryptionProof)).to.be.reverted;
      await (await grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      expect((await grimoire.roomInfo(roomId)).state).to.eq(ROOM.Revealed);
      await expect(
        grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof),
      ).to.be.revertedWithCustomError(grimoire, "NotRevealing");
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

      const input = fhevm.createEncryptedInput(address, host.address);
      levelLocks.forEach((l) => input.add8(l));
      const enc = await input.encrypt();
      await record("createRoom", grimoire.createRoom([enc.handles[0], enc.handles[1], enc.handles[2]], enc.inputProof));
      const roomId = await grimoire.roomCount();
      await record("brew (2 ingredients)", grimoire.brew(roomId, [0, 1]));
      await record("brew (3 ingredients)", grimoire.brew(roomId, [2, 3, 4]));

      // Find a drunk potion whose effect reaches a goal, so askStone does real FHE work. A fair
      // table has a stable recipe for every goal (isFair), so walking all recipes terminates.
      const recipes = game.allRecipes().map((r) => r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id)));
      let potionId = 2n;
      for (let next = 0; ; next++) {
        await record("drink", grimoire.drink(roomId, potionId));
        const dec = await fhevm.publicDecrypt([(await grimoire.potionInfo(roomId, potionId)).effectHandle]);
        await record(
          "finalizeDrink",
          grimoire.finalizeDrink(roomId, potionId, dec.abiEncodedClearValues, dec.decryptionProof),
        );
        const e = (await grimoire.potionInfo(roomId, potionId)).effect;
        const mask = await grimoire.goalMask({
          size: e.size,
          gravity: e.gravity,
          speed: e.speed,
          backfire: e.backfire,
        });
        if (mask !== 0n) break;
        expect(next, "no recipe reaches any goal").to.be.lessThan(recipes.length);
        potionId = await brew(roomId, recipes[next]);
      }
      await record("askStone", grimoire.askStone(roomId, potionId, 0));
      const q = await grimoire.questionInfo(roomId, (await grimoire.roomInfo(roomId)).questionCount);
      const ans = await fhevm.publicDecrypt([q.answerHandle]);
      await record("finalizeStone", grimoire.finalizeStone(roomId, 1, ans.abiEncodedClearValues, ans.decryptionProof));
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
