// Live end-to-end round against the deployed contract on Sepolia, through the Zama relayer:
// createRoom -> (brew -> drink -> publicDecrypt -> finalizeDrink, then openStone for every stone the
// stored effect opens) until the three stones are open and the room is won (RoomWon) ->
// revealGrimoire -> publicDecrypt -> finalizeReveal, then checks every drunk effect against the
// revealed table. Every potion is brewed for a throwaway session key, as in the game: the script
// reads each private tasting note with Zama user decryption signed by that key, checks it against
// the proven effect, and checks that the host cannot decrypt it. The same key gets the round's
// private clue (sealClue), user-decrypts it, and the script checks it against the revealed table.
// Records every tx hash in deployments/sepolia-smoke.json.
//
//   npm run smoke:sepolia
import fs from "node:fs";
import path from "node:path";
import { ZamaSDK } from "@zama-fhe/sdk";
import { sepolia } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";
import { JsonRpcProvider, Log, Wallet } from "ethers";
import hre from "hardhat";

import { BlindBrewGrimoire__factory } from "../types";
import { decodeClue, revealedTable, STONE_GOALS, STONES } from "../src/blindBrewGrimoire";
import { loadGame } from "../test/helpers/game";

const deploymentsDir = path.join(__dirname, "..", "deployments");
type Hex = `0x${string}`;

async function retry<T>(label: string, fn: () => Promise<T>, attempts = 20, delayMs = 6000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || (e as { fatal?: boolean }).fatal) throw e;
      console.log(`  ${label}: not ready (${(e as Error).message.slice(0, 80)}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function main() {
  if (hre.network.name !== "sepolia") throw new Error("run with --network sepolia");
  const rpcUrl = (hre.network.config as { url: string }).url;
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  if (!privateKey) throw new Error("set DEPLOYER_PRIVATE_KEY in contracts/.env");
  const { address } = JSON.parse(fs.readFileSync(path.join(deploymentsDir, "sepolia.json"), "utf8"));

  // Same client setup as the game server (server/sepoliaChain.js): ethers wallet + @zama-fhe/sdk
  // with its Node relayer, optional relayer API key sent as x-api-key.
  const provider = new JsonRpcProvider(rpcUrl);
  const host = new Wallet(privateKey, provider);
  const grimoire = BlindBrewGrimoire__factory.connect(address, host);
  const apiKey = process.env.RELAYER_API_KEY;
  const chain = {
    ...sepolia,
    network: rpcUrl,
    ...(apiKey && { auth: { __type: "ApiKeyHeader" as const, value: apiKey } }),
  };
  const zama = new ZamaSDK(createConfig({ chains: [chain], signer: host, relayers: { [sepolia.id]: node() } }));
  // The brewing player's session key, as in the game: it holds no funds, only signs the EIP-712
  // user decryption request for its tasting notes.
  const session = Wallet.createRandom(provider);
  const sessionZama = new ZamaSDK(
    createConfig({ chains: [chain], signer: session, relayers: { [sepolia.id]: node() } }),
  );
  // Real Sepolia gas per call: the mock's figures include its on-chain cleartext executors.
  const steps: { step: string; tx: string; gasUsed: number }[] = [];
  // A load-balanced RPC can answer the next estimateGas from a node a block behind, which then
  // reverts on stale state (seen live: WrongPotionState(None) right after brew). Wait 2 blocks per
  // tx and retry only failed gas estimations: those never reach the chain, so retrying is safe.
  const send = async (
    label: string,
    call: () => Promise<{
      hash: string;
      wait(confirms?: number): Promise<{ gasUsed: bigint; logs: readonly Log[] } | null>;
    }>,
  ) => {
    const tx = await retry(
      `${label} estimateGas`,
      async () => {
        try {
          return await call();
        } catch (e) {
          if ((e as { action?: string }).action !== "estimateGas") throw Object.assign(e as Error, { fatal: true });
          throw e;
        }
      },
      5,
      12_000,
    );
    const receipt = await tx.wait(2);
    console.log(`${label.padEnd(16)} ${tx.hash}  gas ${receipt?.gasUsed}`);
    steps.push({ step: label, tx: tx.hash, gasUsed: Number(receipt?.gasUsed) });
    return receipt!.logs;
  };
  // Every id and value comes from the tx's own events, never from a view call that a lagging
  // RPC node could answer from an older block.
  const event = (logs: readonly Log[], name: string) => {
    for (const log of logs) {
      const parsed = grimoire.interface.parseLog(log);
      if (parsed?.name === name) return parsed.args;
    }
    throw new Error(`no ${name} event`);
  };
  const publicDecrypt = (label: string, handles: string[]) =>
    retry(label, () => zama.decryption.decryptPublicValues(handles as Hex[]));

  const created = await send("createRoom", () => grimoire.createRoom());
  const roomId: bigint = event(created, "RoomCreated").roomId;

  // The player's private clue: one field of the table, picked by the contract and granted to the
  // session key alone, which user-decrypts it; the host that paid for it is refused.
  const sealed = event(await send("sealClue", () => grimoire.sealClue(roomId, session.address)), "ClueSealed");
  const clueHandle = sealed.clueHandle as Hex;
  const sealedClue = { encryptedValue: clueHandle, contractAddress: address as Hex };
  const field = (await retry("userDecrypt", () => sessionZama.decryption.decryptValues([sealedClue])))[clueHandle];
  const clue = decodeClue(sealed.ingredient, sealed.property, field as bigint);
  const hostReadClue = await zama.decryption.decryptValues([sealedClue]).then(
    () => true,
    () => false,
  );
  if (hostReadClue) throw new Error("the host decrypted a clue granted to the player alone");
  console.log(`private clue: ${clue.ingredient} ${clue.property} ${clue.value}; the host cannot decrypt it`);

  // Brew and drink potions, opening each stone with the first potion whose proven effect opens it,
  // until the room is won: a whole winning round, decided on chain. Like a player, the script
  // deduces from the public effects: it keeps the tables still possible and brews next the recipe
  // most likely to open a stone not open yet.
  const game = await loadGame();
  const goals = STONES.map((_, s) => game.POTION_GOALS[STONE_GOALS[s]]);
  const allRecipes = game.allRecipes().map((r) => r.map((id) => game.INGREDIENTS.findIndex((i) => i.id === id)));
  type Row = [number, number, number, number];
  const seenTables = new Set<string>();
  let candidates: Row[][] = [];
  for (const set of game.profileSets())
    for (const perm of permutations(8)) {
      const rows = perm.map((j) => set[j]);
      if (seenTables.has(rows.join())) continue;
      seenTables.add(rows.join());
      candidates.push(rows.map((r) => [0, 1, 2, 3].map((k) => ((r >> (5 * k)) & 31) - game.RANGE) as Row));
    }
  const sumsOf = (t: Row[], recipe: number[]) => [0, 1, 2, 3].map((k) => recipe.reduce((a, i) => a + t[i][k], 0));
  const opensMemo = new Map<string, boolean[]>();
  const opensAll = (sums: number[]) => {
    const key = sums.join();
    if (!opensMemo.has(key)) {
      const fx = game.effectOf({ size: sums[0], gravity: sums[1], speed: sums[2], instability: sums[3] });
      opensMemo.set(
        key,
        goals.map((g) => !fx.backfire && g.passes(game.reach(fx))),
      );
    }
    return opensMemo.get(key)!;
  };
  const nextRecipe = (used: Set<string>, needed: number[]) => {
    const sample =
      candidates.length > 3000
        ? candidates.filter((_, i) => i % Math.ceil(candidates.length / 3000) === 0)
        : candidates;
    let best: number[] = allRecipes[0];
    let bestScore = -1;
    for (const recipe of allRecipes) {
      if (used.has(recipe.join())) continue;
      const score = sample.reduce(
        (a, t) => a + (opensAll(sumsOf(t, recipe)).some((o, s) => o && needed.includes(s)) ? 1 : 0),
        0,
      );
      if (score > bestScore) [best, bestScore] = [recipe, score];
    }
    return best;
  };
  const MAX_POTIONS = 24;
  const drunk: { recipe: number[]; effect: { size: bigint; gravity: bigint; speed: bigint; backfire: boolean } }[] = [];
  const opened: { stone: string; potionId: number; recipe: number[] }[] = [];
  let won = false;
  const used = new Set<string>();
  while (!won && drunk.length < MAX_POTIONS) {
    const recipe = nextRecipe(
      used,
      [0, 1, 2].filter((s) => !opened.some((o) => o.stone === STONES[s])),
    );
    used.add(recipe.join());
    const brewed = await send("brew", () => grimoire.brew(roomId, recipe, session.address));
    const potionId: bigint = event(brewed, "PotionBrewed").potionId;
    const noteHandle = event(brewed, "TastingNoteSealed").noteHandle as Hex;
    const note = { encryptedValue: noteHandle, contractAddress: address as Hex };
    const unstable = (await retry("userDecrypt", () => sessionZama.decryption.decryptValues([note])))[noteHandle];
    if (drunk.length === 0) {
      // The host pays for every brew yet is not on the note's ACL: the relayer refuses it
      const hostRead = await zama.decryption.decryptValues([note]).then(
        () => true,
        () => false,
      );
      if (hostRead) throw new Error("the host decrypted a tasting note granted to the brewer alone");
      console.log("tasting note: the host cannot decrypt it");
    }
    const effectHandle: string = event(
      await send("drink", () => grimoire.drink(roomId, potionId)),
      "DrinkRequested",
    ).effectHandle;
    const drinkDec = await publicDecrypt("publicDecrypt", [effectHandle]);
    const finalized = await send("finalizeDrink", () =>
      grimoire.finalizeDrink(roomId, potionId, drinkDec.abiEncodedClearValues, drinkDec.decryptionProof),
    );
    const e = event(finalized, "PotionDrunk");
    const effect = { size: e.size, gravity: e.gravity, speed: e.speed, backfire: e.backfire };
    if (unstable !== effect.backfire)
      throw new Error(`potion ${recipe}: tasting note ${unstable}, effect ${effect.backfire}`);
    drunk.push({ recipe, effect });
    // Views read at the finalize's own block, which a node one block behind still has
    const at = { blockTag: finalized[0].blockNumber };
    candidates = candidates.filter((t) => {
      const sums = sumsOf(t, recipe);
      const backfire = sums[3] >= game.UNSTABLE_AT;
      return backfire
        ? effect.backfire
        : !effect.backfire &&
            sums.slice(0, 3).join() === [effect.size, effect.gravity, effect.speed].map(Number).join();
    });
    console.log(
      `potion ${recipe}: size ${effect.size}, gravity ${effect.gravity}, speed ${effect.speed}, backfire ${effect.backfire} (private note said ${unstable ? "unstable" : "stable"}); ${candidates.length} tables still possible`,
    );

    for (let stone = 0; stone < STONES.length; stone++) {
      if (opened.some((o) => o.stone === STONES[stone])) continue;
      if (!(await grimoire.opensStone(roomId, potionId, stone, at))) continue;
      const logs = await send("openStone", () => grimoire.openStone(roomId, potionId, stone));
      event(logs, "StoneOpened");
      opened.push({ stone: STONES[stone], potionId: Number(potionId), recipe });
      console.log(`potion ${recipe} opens the ${STONES[stone]}`);
      if (logs.some((l) => grimoire.interface.parseLog(l)?.name === "RoomWon")) won = true;
    }
  }
  console.log(won ? "room won on chain" : `room not won after ${drunk.length} potions`);

  const handles: string[] = [
    ...event(await send("revealGrimoire", () => grimoire.revealGrimoire(roomId)), "RevealRequested").handles,
  ];
  const revealDec = await publicDecrypt("publicDecrypt", handles);
  const { table } = event(
    await send("finalizeReveal", () =>
      grimoire.finalizeReveal(roomId, revealDec.abiEncodedClearValues, revealDec.decryptionProof),
    ),
    "GrimoireRevealed",
  );
  const revealed = revealedTable(table);

  // Every effect released during the round must follow from the revealed table.
  for (const { recipe, effect } of drunk) {
    const sum = (p: "size" | "gravity" | "speed" | "instability") =>
      recipe.reduce((a, i) => a + revealed.table[i][p], 0);
    const ok =
      sum("instability") >= 3
        ? effect.backfire
        : !effect.backfire &&
          [sum("size"), sum("gravity"), sum("speed")].join() === [effect.size, effect.gravity, effect.speed].join();
    if (!ok) throw new Error(`potion ${recipe} does not match the revealed table`);
  }
  console.log(`all ${drunk.length} effects match the revealed table`);
  const told = revealed.table.find((row) => row.id === clue.ingredient)![clue.property];
  if (told !== clue.value) throw new Error(`clue ${clue.ingredient} ${clue.property}: ${clue.value}, table ${told}`);
  console.log("the private clue matches the revealed table");

  const out = { address, roomId: Number(roomId), steps, clue, potions: drunk, opened, won, revealed };
  fs.writeFileSync(
    path.join(deploymentsDir, "sepolia-smoke.json"),
    JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 2) + "\n",
  );
}

/** Every ordering of 0..n-1. */
function permutations(n: number): number[][] {
  const out: number[][] = [];
  const a = Array.from({ length: n }, (_, i) => i);
  const go = (k: number) => {
    if (k === n) return void out.push([...a]);
    for (let i = k; i < n; i++) {
      [a[k], a[i]] = [a[i], a[k]];
      go(k + 1);
      [a[k], a[i]] = [a[i], a[k]];
    }
  };
  go(0);
  return out;
}

// Exit explicitly: the SDK's relayer worker keeps the event loop alive after the round.
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
