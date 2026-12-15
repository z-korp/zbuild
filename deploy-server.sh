#!/usr/bin/env bash
# Deploy the multiplayer relay to the VPS (systemd unit zfusion-ws, behind Caddy).
# The server needs server/*.js, visit-summary.mjs, shared/*.js, the contract's ABI and contracts/src
# helper, and the npm deps in server/package.json. Local grimoire by default (no env beyond HOST/PORT in the unit). FHEVM
# mode reads $DIR/server/.env (GRIMOIRE_MODE=fhevm, SEPOLIA_RPC_URL, GRIMOIRE_PRIVATE_KEY, see
# server/.env.example): put it there by hand, chmod 600, owned by zfusion; this script never copies it.
# Each deploy first snapshots /opt/zfusion-ws to /opt/zfusion-ws.bak-<UTC timestamp>.
# Roll back:  ssh herdr-vps 'B=/opt/zfusion-ws.bak-<ts>; rm -rf /opt/zfusion-ws && cp -a "$B" /opt/zfusion-ws && systemctl restart zfusion-ws'
set -euo pipefail
HOST=${HOST:-herdr-vps}
DIR=/opt/zfusion-ws
cd "$(dirname "$0")"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
ssh "$HOST" "set -e; cp -a $DIR $DIR.bak-$STAMP && echo backup: $DIR.bak-$STAMP
  rm -f $DIR/server/*.js $DIR/shared/*.js; mkdir -p $DIR/contracts/abi $DIR/contracts/src"
scp -q server/*.js server/visit-summary.mjs server/package.json server/package-lock.json "$HOST:$DIR/server/"
scp -q shared/*.js "$HOST:$DIR/shared/"
# FHEVM mode: the contracts' ABIs (grimoire + MushySkins) and index/decode helpers (server/sepoliaChain.js,
# server/fhevmGrimoire.js);
# Node >= 22.18 imports the .ts helper directly (type stripping)
scp -q contracts/abi/BlindBrewGrimoire.json contracts/abi/MushySkins.json "$HOST:$DIR/contracts/abi/"
scp -q contracts/src/blindBrewGrimoire.ts "$HOST:$DIR/contracts/src/"
ssh "$HOST" "cd $DIR/server && npm ci --omit=dev --silent && chown -R zfusion:zfusion $DIR && systemctl restart zfusion-ws && sleep 1 && systemctl is-active zfusion-ws"
