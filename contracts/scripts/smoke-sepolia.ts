// Live end-to-end round against the deployed contract on Sepolia, through the Zama relayer:
// createRoom -> brew -> drink -> publicDecrypt -> finalizeDrink -> askStone (-> finalizeStone)
// -> revealGrimoire -> publicDecrypt -> finalizeReveal, then checks the drunk effect against the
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
import { GOALS, lockValues, revealedTable, STONES } from "../src/blindBrewGrimoire";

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

  // The level's lock map: island <- leap, ledge <- giant, burrow <- tiny.
  const { encryptedValues, inputProof } = await zama.encrypt({
    values: lockValues({ island: "leap", ledge: "giant", burrow: "tiny" }).map((v) => ({
      type: "euint8",
      value: BigInt(v),
    })),
    contractAddress: address,
    userAddress: host.address as Hex,
  });
  const created = await send("createRoom", () =>
    grimoire.createRoom([encryptedValues[0], encryptedValues[1], encryptedValues[2]], inputProof),
  );
  const roomId: bigint = event(created, "RoomCreated").roomId;

  // Brew and drink potions until one reaches a goal, then ask the stone locked by that goal, so the
  // encrypted yes/no (askStone -> publicDecrypt -> finalizeStone) runs live and answers "yes".
  const goalOf = { island: "leap", ledge: "giant", burrow: "tiny" } as const;
  const recipes = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];
  const drunk: { recipe: number[]; effect: { size: bigint; gravity: bigint; speed: bigint; backfire: boolean } }[] = [];
  let question: { stone: string; opens: boolean; viaDecryption: boolean } | undefined;
  for (const recipe of recipes) {
    const potionId: bigint = event(await send("brew", () => grimoire.brew(roomId, recipe)), "PotionBrewed").potionId;
    const effectHandle: string = event(
      await send("drink", () => grimoire.drink(roomId, potionId)),
      "DrinkRequested",
    ).effectHandle;
    const drinkDec = await publicDecrypt("publicDecrypt", [effectHandle]);
    const e = event(
      await send("finalizeDrink", () =>
        grimoire.finalizeDrink(roomId, potionId, drinkDec.abiEncodedClearValues, drinkDec.decryptionProof),
      ),
      "PotionDrunk",
    );
    const effect = { size: e.size, gravity: e.gravity, speed: e.speed, backfire: e.backfire };
    drunk.push({ recipe, effect });
    console.log(
      `potion ${recipe}: size ${effect.size}, gravity ${effect.gravity}, speed ${effect.speed}, backfire ${effect.backfire}`,
    );

    const mask = Number(await grimoire.goalMask(effect)); // pure function, no state read
    const stone = STONES.findIndex((s) => mask & (1 << GOALS.indexOf(goalOf[s])));
    if (stone < 0) continue;
    const asked = await send("askStone", () => grimoire.askStone(roomId, potionId, stone));
    const { questionId, answerHandle } = event(asked, "StoneAsked");
    const dec = await publicDecrypt("publicDecrypt", [answerHandle]);
    const opens: boolean = event(
      await send("finalizeStone", () =>
        grimoire.finalizeStone(roomId, questionId, dec.abiEncodedClearValues, dec.decryptionProof),
      ),
      "StoneAnswered",
    ).opens;
    question = { stone: STONES[stone], opens, viaDecryption: true };
    console.log(`stone ${STONES[stone]} opens: ${opens}`);
    if (!opens) throw new Error("the stone locked by a reached goal should open");
    break;
  }
  if (!question) console.warn("no potion reached a goal in this run: askStone not exercised");

  const handles: string[] = [
    ...event(await send("revealGrimoire", () => grimoire.revealGrimoire(roomId)), "RevealRequested").handles,
  ];
  const revealDec = await publicDecrypt("publicDecrypt", handles);
  const { table, locks } = event(
    await send("finalizeReveal", () =>
      grimoire.finalizeReveal(roomId, revealDec.abiEncodedClearValues, revealDec.decryptionProof),
    ),
    "GrimoireRevealed",
  );
  const revealed = revealedTable(table, locks);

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
  console.log(`revealed locks ${JSON.stringify(revealed.locks)}; all ${drunk.length} effects match the revealed table`);

  const out = { address, roomId: Number(roomId), steps, potions: drunk, question, revealed };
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
