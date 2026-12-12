// Writes abi/BlindBrewGrimoire.json and abi/MushySkins.json from the compiled artifacts (run after `npm run compile`):
//   npx hardhat run scripts/export-abi.ts
// The committed file is what the game server's adapter imports; test/abi.ts fails if it drifts.
import fs from "node:fs";
import path from "node:path";
import { artifacts } from "hardhat";

async function main() {
  for (const name of ["BlindBrewGrimoire", "MushySkins"]) {
    const { abi } = await artifacts.readArtifact(name);
    const out = path.join(__dirname, "..", "abi", `${name}.json`);
    fs.writeFileSync(out, JSON.stringify(abi, null, 2) + "\n");
    console.log(`wrote ${path.relative(process.cwd(), out)} (${abi.length} entries)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
