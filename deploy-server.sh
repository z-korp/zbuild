#!/usr/bin/env bash
# Deploy the multiplayer relay to the VPS (systemd unit zfusion-ws, behind Caddy).
# The server needs only server/*.js, shared/*.js and the npm deps in server/package.json
# (no env vars beyond HOST/PORT set in the unit, no private key).
# Each deploy first snapshots /opt/zfusion-ws to /opt/zfusion-ws.bak-<UTC timestamp>.
# Roll back:  ssh herdr-vps 'B=/opt/zfusion-ws.bak-<ts>; rm -rf /opt/zfusion-ws && cp -a "$B" /opt/zfusion-ws && systemctl restart zfusion-ws'
set -euo pipefail
HOST=${HOST:-herdr-vps}
DIR=/opt/zfusion-ws
cd "$(dirname "$0")"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
ssh "$HOST" "set -e; cp -a $DIR $DIR.bak-$STAMP && echo backup: $DIR.bak-$STAMP
  rm -f $DIR/server/*.js $DIR/shared/*.js"
scp -q server/*.js server/package.json server/package-lock.json "$HOST:$DIR/server/"
scp -q shared/*.js "$HOST:$DIR/shared/"
ssh "$HOST" "cd $DIR/server && npm ci --omit=dev --silent && chown -R zfusion:zfusion $DIR && systemctl restart zfusion-ws && sleep 1 && systemctl is-active zfusion-ws"
