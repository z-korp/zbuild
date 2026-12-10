// Verify the deployed BlindBrewGrimoire on Sourcify (API v2), a second proof of the source next to
// Etherscan's. hardhat-verify 2.x still calls Sourcify's removed API v1, so this script sends the
// compiler's standard JSON input itself and waits for the result.
//
//   npx hardhat run scripts/verify-sourcify.ts            (address from deployments/sepolia.json)
import fs from "node:fs";
import path from "node:path";
import hre from "hardhat";

const API = "https://sourcify.dev/server";
const FQN = "contracts/BlindBrewGrimoire.sol:BlindBrewGrimoire";
const headers = { "content-type": "application/json", "user-agent": "blind-brew-deploy/1.0" };

export async function verifyOnSourcify(chainId: number, address: string): Promise<string> {
  const existing = await fetch(`${API}/v2/contract/${chainId}/${address}`, { headers });
  if (existing.ok) {
    const { match } = (await existing.json()) as { match?: string };
    if (match) return match;
  }
  const buildInfo = await hre.artifacts.getBuildInfo(FQN);
  if (!buildInfo) throw new Error(`no build info for ${FQN}: compile first`);
  const sent = await fetch(`${API}/v2/verify/${chainId}/${address}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      stdJsonInput: buildInfo.input,
      compilerVersion: buildInfo.solcLongVersion,
      contractIdentifier: FQN,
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
