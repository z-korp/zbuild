// Verify a deployed contract (BlindBrewGrimoire by default) on Sourcify (API v2), a second proof of the source next to
// Etherscan's. hardhat-verify 2.x still calls Sourcify's removed API v1, so this script sends the
// compiler's standard JSON input itself and waits for the result.
//
//   npx hardhat run scripts/verify-sourcify.ts            (address from deployments/sepolia.json)
import fs from "node:fs";
import path from "node:path";
import hre from "hardhat";

const API = "https://sourcify.dev/server";
const GRIMOIRE_FQN = "contracts/BlindBrewGrimoire.sol:BlindBrewGrimoire";
const headers = { "content-type": "application/json", "user-agent": "blind-brew-deploy/1.0" };

export async function verifyOnSourcify(chainId: number, address: string, fqn = GRIMOIRE_FQN): Promise<string> {
  const existing = await fetch(`${API}/v2/contract/${chainId}/${address}`, { headers });
  if (existing.ok) {
    const { match } = (await existing.json()) as { match?: string };
    if (match) return match;
  }
  const buildInfo = await hre.artifacts.getBuildInfo(fqn);
  if (!buildInfo) throw new Error(`no build info for ${fqn}: compile first`);
  const sent = await fetch(`${API}/v2/verify/${chainId}/${address}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      stdJsonInput: buildInfo.input,
      compilerVersion: buildInfo.solcLongVersion,
      contractIdentifier: fqn,
    }),
  });
  if (!sent.ok) throw new Error(`Sourcify refused the request: ${sent.status} ${await sent.text()}`);
  const { verificationId } = (await sent.json()) as { verificationId: string };
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const job = (await (await fetch(`${API}/v2/verify/${verificationId}`, { headers })).json()) as {
      isJobCompleted: boolean;
      error?: { message: string };
      contract?: { match?: string };
    };
    if (!job.isJobCompleted) continue;
    if (job.error) throw new Error(`Sourcify: ${job.error.message}`);
    return job.contract?.match ?? "unknown";
  }
  throw new Error("Sourcify did not finish within 5 minutes");
}

/**
 * Verify on Etherscan with hardhat-verify. Tolerates re-runs against an already verified address
 * (as z-korp/Perudo's deploy task does); Etherscan may not have indexed the bytecode yet, so it
 * retries a few times before giving up.
 */
export async function verifyOnEtherscan(address: string, constructorArguments: unknown[] = []): Promise<void> {
  if (!process.env.ETHERSCAN_API_KEY) {
    console.warn(`ETHERSCAN_API_KEY unset: skipped verification (npx hardhat verify --network sepolia ${address})`);
    return;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      await hre.run("verify:verify", { address, constructorArguments });
      return;
    } catch (e) {
      const msg = (e as Error).message;
      if (/already verified/i.test(msg)) {
        console.log("already verified");
        return;
      }
      if (attempt >= 6) throw e;
      console.log(`verify attempt ${attempt} failed (${msg.slice(0, 100)}), retrying in 20 s`);
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
}

async function main() {
  const file = path.join(__dirname, "..", "deployments", "sepolia.json");
  const { chainId, address } = JSON.parse(fs.readFileSync(file, "utf8"));
  console.log(`Sourcify verified ${address} (${await verifyOnSourcify(chainId, address)})`);
  console.log(`https://repo.sourcify.dev/${chainId}/${address}`);
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
