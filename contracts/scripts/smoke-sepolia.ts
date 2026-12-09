// Live end-to-end round against the deployed contract on Sepolia, through the Zama relayer:
// createRoom -> brew -> drink -> publicDecrypt -> finalizeDrink -> askStone (-> finalizeStone)
// -> revealGrimoire -> publicDecrypt -> finalizeReveal, then checks the drunk effect against the
// revealed table. Records every tx hash in deployments/sepolia-smoke.json.
//
//   npm run smoke:sepolia
import fs from "node:fs";
import path from "node:path";
import hre, { ethers } from "hardhat";

import { BlindBrewGrimoire } from "../types";
import { lockValues, revealedTable, STONES } from "../src/blindBrewGrimoire";

const deploymentsDir = path.join(__dirname, "..", "deployments");

async function retry<T>(label: string, fn: () => Promise<T>, attempts = 20, delayMs = 6000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts) throw e;
      console.log(`  ${label}: not ready (${(e as Error).message.slice(0, 80)}), retry ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function main() {
  if (hre.network.name !== "sepolia") throw new Error("run with --network sepolia");
  const { address } = JSON.parse(fs.readFileSync(path.join(deploymentsDir, "sepolia.json"), "utf8"));
  const [host] = await ethers.getSigners();
  const grimoire = (await ethers.getContractAt("BlindBrewGrimoire", address, host)) as unknown as BlindBrewGrimoire;
  // The FHEVM Hardhat plugin talks to the Zama Sepolia relayer itself (same path as z-korp/Perudo):
  // initialise it once, then use the same createEncryptedInput / publicDecrypt API as the mock tests.
  await hre.fhevm.initializeCLIApi();
  const relayer = hre.fhevm;
  const txs: Record<string, string> = {};
  const send = async (label: string, p: Promise<{ hash: string; wait(): Promise<unknown> }>) => {
    const tx = await p;
    console.log(`${label.padEnd(16)} ${tx.hash}`);
    await tx.wait();
    txs[label] = tx.hash;
  };
  const publicDecrypt = (label: string, handles: string[]) => retry(label, () => relayer.publicDecrypt(handles));

  // The level's lock map: island <- leap, ledge <- giant, burrow <- tiny.
  const input = relayer.createEncryptedInput(address, host.address);
  for (const l of lockValues({ island: "leap", ledge: "giant", burrow: "tiny" })) input.add8(l);
  const enc = await input.encrypt();
  await send("createRoom", grimoire.createRoom([enc.handles[0], enc.handles[1], enc.handles[2]], enc.inputProof));
  const roomId = await grimoire.roomCount();

  const recipe = [0, 1];
  await send("brew", grimoire.brew(roomId, recipe));
  const potionId = (await grimoire.roomInfo(roomId)).potionCount;
  await send("drink", grimoire.drink(roomId, potionId));
  const drinkDec = await publicDecrypt("publicDecrypt", [(await grimoire.potionInfo(roomId, potionId)).effectHandle]);
  await send(
    "finalizeDrink",
    grimoire.finalizeDrink(roomId, potionId, drinkDec.abiEncodedClearValues, drinkDec.decryptionProof),
  );
  const effect = (await grimoire.potionInfo(roomId, potionId)).effect;
  console.log(
    `effect: size ${effect.size}, gravity ${effect.gravity}, speed ${effect.speed}, backfire ${effect.backfire}`,
  );

  await send("askStone", grimoire.askStone(roomId, potionId, 0));
  const questionId = (await grimoire.roomInfo(roomId)).questionCount;
  let q = await grimoire.questionInfo(roomId, questionId);
  if (q.state === 1n) {
    const dec = await publicDecrypt("publicDecrypt", [q.answerHandle]);
    await send(
      "finalizeStone",
      grimoire.finalizeStone(roomId, questionId, dec.abiEncodedClearValues, dec.decryptionProof),
    );
    q = await grimoire.questionInfo(roomId, questionId);
  }
  console.log(`stone ${STONES[0]} opens: ${q.opens}`);

  await send("revealGrimoire", grimoire.revealGrimoire(roomId));
  const revealDec = await publicDecrypt("publicDecrypt", [...(await grimoire.revealHandles(roomId))]);
  await send(
    "finalizeReveal",
    grimoire.finalizeReveal(roomId, revealDec.abiEncodedClearValues, revealDec.decryptionProof),
  );
  const { table, locks } = await grimoire.revealedGrimoire(roomId);
  const revealed = revealedTable(table, locks);

  const sum = (p: "size" | "gravity" | "speed" | "instability") => recipe.reduce((a, i) => a + revealed.table[i][p], 0);
  const backfire = sum("instability") >= 3;
  const ok = backfire
    ? effect.backfire
    : !effect.backfire &&
      [sum("size"), sum("gravity"), sum("speed")].join() === [effect.size, effect.gravity, effect.speed].join();
  console.log(`revealed locks ${JSON.stringify(revealed.locks)}; effect matches revealed table: ${ok}`);
  if (!ok) throw new Error("drunk effect does not match the revealed table");

  const out = {
    address,
    roomId: Number(roomId),
    potionId: Number(potionId),
    txs,
    effect: { size: effect.size, gravity: effect.gravity, speed: effect.speed, backfire: effect.backfire },
    revealed,
  };
  fs.writeFileSync(
    path.join(deploymentsDir, "sepolia-smoke.json"),
    JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 2) + "\n",
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
