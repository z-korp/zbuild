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
  before(async function () {
    if (!fhevm.isMock) {
      console.warn("This suite runs on the FHEVM mock only (npx hardhat test)");
      this.skip();
    }
    game = await loadGame();
    [host, player] = await ethers.getSigners();
  });

  beforeEach(async function () {
    const factory = (await ethers.getContractFactory("BlindBrewGrimoire")) as BlindBrewGrimoire__factory;
    grimoire = await factory.deploy();
    address = await grimoire.getAddress();
  });

  async function createRoom(from = host): Promise<bigint> {
    await (await grimoire.connect(from).createRoom()).wait();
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
      expect(await grimoire.GOAL_COUNT()).to.eq(game.POTION_GOALS.length);
      expect(game.POTION_GOALS.map((g) => g.id)).to.deep.eq(["leap", "giant", "tiny"]);
      expect(game.STONE_SPOTS.map((s) => s.id)).to.deep.eq(Object.keys(STONE));
    });

    it("every built-in profile set is fair per the game's isFair(), and no two are the same multiset", async function () {
      const sets = game.profileSets();
      expect(sets.length).to.eq(Number(await grimoire.PROFILE_SET_COUNT()));
      for (const set of sets) expect(game.isFair(toTable(game, set))).to.eq(true);
      expect(new Set(sets.map((s) => [...s].sort((a, b) => a - b).join())).size).to.eq(sets.length);
    });

    it("opensStone() is the game's public stone rule for every stable sum, stone and backfire", async function () {
      const span = 3 * game.RANGE;
      const spots = game.STONE_SPOTS.map(({ id }) => game.POTION_GOALS.find((g) => g.id === game.STONE_LOCKS[id])!);
      const calls: Promise<void>[] = [];
      for (let size = -span; size <= span; size += 2)
        for (let gravity = -span; gravity <= span; gravity += 2)
          for (let speed = -span; speed <= span; speed += 2) {
            const fx = game.effectOf({ size, gravity, speed, instability: 0 });
            spots.forEach((goal, stone) =>
              calls.push(
                grimoire.opensStone(stone, { size, gravity, speed, backfire: false }).then((opens) => {
                  expect(opens, `stone ${stone}, sums ${size},${gravity},${speed}`).to.eq(goal.passes(game.reach(fx)));
                }),
              ),
            );
          }
      await Promise.all(calls);
      for (let stone = 0; stone < 3; stone++)
        expect(await grimoire.opensStone(stone, { size: -9, gravity: -9, speed: 9, backfire: true })).to.eq(false);
      await expect(
        grimoire.opensStone(3, { size: 0, gravity: 0, speed: 0, backfire: false }),
      ).to.be.revertedWithCustomError(grimoire, "InvalidStone");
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

    it("different rooms get different encrypted draws, from different sets", async function () {
      this.timeout(120_000);
      const sets = game.profileSets().map((s) => [...s].sort((a, b) => a - b).join());
      const draws = new Set<string>();
      const used = new Set<number>();
      for (let i = 0; i < 6; i++) {
        const { rows } = await revealAndFinalize(await createRoom());
        draws.add(rows.join());
        used.add(sets.indexOf([...rows].sort((a, b) => a - b).join()));
      }
      expect(draws.size).to.be.greaterThan(1);
      expect(used.size, "6 draws among 32 sets all on one set").to.be.greaterThan(1);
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
        await expect(grimoire.brew(roomId, ids)).to.be.revertedWithCustomError(grimoire, "InvalidRecipe");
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
      await expect(asPlayer.brew(roomId, [0, 1])).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.drink(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(asPlayer.discard(roomId, potionId)).to.be.revertedWithCustomError(grimoire, "NotHost");
      // The player hosts a room of its own: that gives no right over the first one, nor the reverse
      const theirs = await createRoom(player);
      await expect(asPlayer.brew(roomId, [0, 1])).to.be.revertedWithCustomError(grimoire, "NotHost");
      await expect(grimoire.brew(theirs, [0, 1])).to.be.revertedWithCustomError(grimoire, "NotHost");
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
      // A forged value, a damaged or an empty proof fail inside Zama's KMS verifier contract, which
      // recovers the signers from the proof: the revert carries that contract's errors, not ours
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

    it("closes the round: no brew, drink, discard or second reveal afterwards", async function () {
      const roomId = await createRoom();
      const potionId = await brew(roomId, [0, 1]);
      await revealAndFinalize(roomId);
      for (const call of [
        grimoire.brew(roomId, [0, 1]),
        grimoire.drink(roomId, potionId),
        grimoire.discard(roomId, potionId),
        grimoire.revealGrimoire(roomId),
      ])
        await expect(call).to.be.revertedWithCustomError(grimoire, "WrongRoomState").withArgs(ROOM.Revealed);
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
        await expect(grimoire.finalizeReveal(roomId, forged, dec.decryptionProof)).to.be.reverted;
      await (await grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
      expect((await grimoire.roomInfo(roomId)).state).to.eq(ROOM.Revealed);
      await expect(grimoire.finalizeReveal(roomId, dec.abiEncodedClearValues, dec.decryptionProof))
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
      await record("brew (2 ingredients)", grimoire.brew(roomId, [0, 1]));
      await record("brew (3 ingredients)", grimoire.brew(roomId, [2, 3, 4]));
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
