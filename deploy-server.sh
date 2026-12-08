#!/usr/bin/env bash
# Deploy the multiplayer relay to the VPS (systemd unit zfusion-ws, behind Caddy).
set -euo pipefail
HOST=${HOST:-herdr-vps}
cd "$(dirname "$0")"
scp server/index.js server/lab.js server/grimoire.js server/package.json server/package-lock.json "$HOST:/opt/zfusion-ws/server/"
scp shared/*.js "$HOST:/opt/zfusion-ws/shared/"
ssh "$HOST" "cd /opt/zfusion-ws/server && npm ci --omit=dev --silent && chown -R zfusion:zfusion /opt/zfusion-ws && systemctl restart zfusion-ws && sleep 1 && systemctl is-active zfusion-ws"
