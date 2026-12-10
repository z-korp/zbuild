// Live end-to-end round against the deployed contract on Sepolia, through the Zama relayer:
// createRoom -> (brew -> drink -> publicDecrypt -> finalizeDrink, then openStone for every stone the
// stored effect opens) until the three stones are open and the room is won (RoomWon) ->
// revealGrimoire -> publicDecrypt -> finalizeReveal, then checks every drunk effect against the
// revealed table. Records every tx hash in deployments/sepolia-smoke.json.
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
import { revealedTable, STONES } from "../src/blindBrewGrimoire";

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

  // Brew and drink potions, opening each stone with the first potion whose proven effect opens it,
  // until the room is won: a whole winning round, decided on chain.
  const recipes: number[][] = [];
  for (let i = 0; i < 8; i++) for (let j = i; j < 8; j++) recipes.push([i, j]);
  const MAX_POTIONS = 24;
  const drunk: { recipe: number[]; effect: { size: bigint; gravity: bigint; speed: bigint; backfire: boolean } }[] = [];
  const opened: { stone: string; potionId: number; recipe: number[] }[] = [];
  let won = false;
  for (const recipe of recipes.slice(0, MAX_POTIONS)) {
    const potionId: bigint = event(await send("brew", () => grimoire.brew(roomId, recipe)), "PotionBrewed").potionId;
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
    drunk.push({ recipe, effect });
    // Views read at the finalize's own block, which a node one block behind still has
    const at = { blockTag: finalized[0].blockNumber };
    console.log(
      `potion ${recipe}: size ${effect.size}, gravity ${effect.gravity}, speed ${effect.speed}, backfire ${effect.backfire}`,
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
    if (won) break;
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

  const out = { address, roomId: Number(roomId), steps, potions: drunk, opened, won, revealed };
  fs.writeFileSync(
    path.join(deploymentsDir, "sepolia-smoke.json"),
    JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 2) + "\n",
  );
}

// Exit explicitly: the SDK's relayer worker keeps the event loop alive after the round.
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
