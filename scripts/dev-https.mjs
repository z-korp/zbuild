import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { homedir, hostname, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const state = join(homedir(), ".zbuild", "https");
const caRoot = join(state, "ca");
const certFile = join(state, "server.pem");
const keyFile = join(state, "server-key.pem");
const port = 8443;
const setupPort = 8442;
const addresses = [...new Set(Object.values(networkInterfaces()).flat().filter((entry) =>
  entry && !entry.internal && entry.family === "IPv4" &&
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
).map((entry) => entry.address))];
const names = [...new Set(["localhost", "127.0.0.1", "::1", hostname(), ...addresses])];

if (spawnSync("mkcert", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("Install mkcert first: on macOS, run `brew install mkcert`. See docs/local-https.md for other systems.");
  process.exit(1);
}

// Keys stay outside the repository and Vite's public directory. Do not install
// trust automatically: each client explicitly trusts this public CA once.
mkdirSync(caRoot, { recursive: true, mode: 0o700 });
chmodSync(state, 0o700);
chmodSync(caRoot, 0o700);
const generated = spawnSync("mkcert", ["-cert-file", certFile, "-key-file", keyFile, ...names], {
  env: { ...process.env, CAROOT: caRoot }, stdio: "inherit",
});
if (generated.status !== 0) process.exit(generated.status || 1);
chmodSync(keyFile, 0o600);
chmodSync(join(caRoot, "rootCA-key.pem"), 0o600);
const authority = new X509Certificate(readFileSync(join(caRoot, "rootCA.pem")));
const template = readFileSync(join(root, "scripts", "lan-setup.html"), "utf8");
const publicCertificate = authority.raw;
const links = (addresses.length ? addresses : ["localhost"]).map((host) =>
  `<a href="https://${host}:${port}/">https://${host}:${port}/</a> · <a href="https://${host}:${port}/__lan">Check WebGPU</a>`,
).join("<br>");
const page = template.replaceAll("{{FINGERPRINT}}", authority.fingerprint256).replace("{{LINKS}}", links);

// The bootstrap server exposes only instructions and the public certificate.
// It never serves directories, private keys or a generic filesystem path.
function serveSetup(req, res, next) {
  const path = req.url?.split("?")[0];
  if (path === "/ca.cer") {
    res.writeHead(200, { "Content-Type": "application/pkix-cert", "Content-Disposition": 'attachment; filename="zbuild-local-ca.cer"', "Cache-Control": "no-store" });
    res.end(publicCertificate);
  } else if (path === "/__lan" || (!next && path === "/")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(page);
  } else if (next) next();
  else { res.writeHead(404); res.end("Not found"); }
}

const setup = createHttpServer((req, res) => serveSetup(req, res));
let vite;
try {
  vite = await createServer({
    root, configFile: join(root, "vite.config.js"), cacheDir: "node_modules/.vite-https",
    server: { host: "0.0.0.0", port, strictPort: true, https: { key: readFileSync(keyFile), cert: readFileSync(certFile) } },
    plugins: [{ name: "zbuild-lan-setup", configureServer(server) { server.middlewares.use(serveSetup); } }],
  });
  await vite.listen();
  await new Promise((resolve, reject) => {
    setup.once("error", reject);
    setup.listen(setupPort, "0.0.0.0", resolve);
  });
  console.log("\nOn the other computer, open the setup page:");
  for (const host of addresses.length ? addresses : ["localhost"]) console.log(`  http://${host}:${setupPort}/`);
  console.log(`\nPublic CA SHA-256: ${authority.fingerprint256}`);
  console.log("Compare this fingerprint before trusting the certificate on the other computer.\n");
  console.log(`  App on this host: https://localhost:${port}/`);
  for (const host of addresses) console.log(`  App on the network: https://${host}:${port}/`);
} catch (error) {
  setup.close();
  await vite?.close();
  console.error(error.message);
  process.exit(1);
}
let stopping = false;
async function close() {
  if (stopping) return;
  stopping = true;
  setup.close();
  setup.closeAllConnections();
  await vite.close();
  process.exit(0);
}
process.on("SIGINT", close);
process.on("SIGTERM", close);
