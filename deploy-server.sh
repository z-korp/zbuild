#!/usr/bin/env bash
# Deploy the multiplayer relay to the VPS (systemd unit zfusion-ws, behind Caddy).
set -euo pipefail
HOST=${HOST:-herdr-vps}
cd "$(dirname "$0")"
scp server/*.js server/package.json server/package-lock.json "$HOST:/opt/zfusion-ws/server/"
scp shared/*.js "$HOST:/opt/zfusion-ws/shared/"
# FHEVM mode: the contract's ABI and index/decode helpers (server/sepoliaChain.js, server/fhevmGrimoire.js)
ssh "$HOST" "mkdir -p /opt/zfusion-ws/contracts/abi /opt/zfusion-ws/contracts/src"
scp contracts/abi/BlindBrewGrimoire.json "$HOST:/opt/zfusion-ws/contracts/abi/"
scp contracts/src/blindBrewGrimoire.ts "$HOST:/opt/zfusion-ws/contracts/src/"
ssh "$HOST" "cd /opt/zfusion-ws/server && npm ci --omit=dev --silent && chown -R zfusion:zfusion /opt/zfusion-ws && systemctl restart zfusion-ws && sleep 1 && systemctl is-active zfusion-ws"
