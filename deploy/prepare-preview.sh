#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
SRC=$(cd "$(dirname "$0")/.." && pwd)
BASE=/var/www/goodluckcoin/GoodLuckCoin-stage27-preview
DEST=/var/www/goodluckcoin/GoodLuckCoin-stage28-preview
NODE=/opt/glc-node24/bin/node
ENV=/etc/glc-stage27-preview.env
NEWENV=/etc/glc-stage28-preview.env
BOT=/opt/glc-stage2-chatbot/stage25-target.mjs
BD=/etc/systemd/system/glc-stage2-chatbot.service.d/98-stage28-preview.conf
CTRL=/var/lib/glc-stage28-keeper
MAP=/etc/nginx/conf.d/glc-stage25-preview.conf
SITE=$(readlink -f /etc/nginx/sites-enabled/goodluckcoin-stage2)
[ "$(id -u)" -eq 0 ] || { echo 'Run as root on existing VPS'; exit 1; }
case "${1:---prepare}" in
 --status)
  cd "$DEST"
  "$NODE" --env-file="$NEWENV" scripts/check-stage26-ready.mjs
  systemctl is-active goodluckcoin-stage28-preview glc-stage28-keeper glc-stage28-maintenance glc-stage28-archive-operator || true
  test ! -f "$CTRL/status.json" || python3 -m json.tool "$CTRL/status.json"
  test ! -f "$CTRL/archive-operator/status.json" || python3 -m json.tool "$CTRL/archive-operator/status.json"
  exit ;;
 --start-test)
  test -f "$CTRL/prepared"
  cd "$DEST"
  "$NODE" --env-file="$NEWENV" scripts/check-stage26-ready.mjs --require-ready
  systemctl enable --now glc-stage28-keeper glc-stage28-maintenance glc-stage28-archive-operator
  echo 'STAGE28 TEST OPERATORS ENABLED; old main untouched.'
  exit ;;
 --prepare) ;;
 *) echo 'Use --prepare, --status or --start-test';exit 2;;
esac
test -x "$NODE"; test -d "$BASE/node_modules"; test -f "$ENV"
test ! -e "$DEST"; test ! -e "$CTRL"; test ! -e "$NEWENV"; test -f "$BOT"; test ! -e "$BD"
for u in goodluckcoin-stage28-preview glc-stage28-keeper glc-stage28-maintenance glc-stage28-archive-operator; do
 test ! -e "/etc/systemd/system/$u.service"
done
exec 9>/run/lock/glc-stage28-preview-install.lock
flock -n 9 || { echo "Another installer is running"; exit 1; }
OLDPORT=$("$NODE" --env-file="$ENV" -p 'process.env.PORT')
[[ "$OLDPORT" =~ ^[0-9]+$ ]]
"$NODE" --env-file="$ENV" -e 'if(process.env.GLC_STAGE2_NETWORK!=="testnet"||process.env.GLC_STAGE2_VAULT!=="0:cd31cf73cb03d92b8cd3919ea5224e90a042757a1e5808db51e829016585a6fb")process.exit(1)'

P=$(python3 - <<'PY'
import socket
with socket.socket() as s:
 s.bind(('127.0.0.1',0)); print(s.getsockname()[1])
PY
)
mkdir "$DEST"; install -d -m 0700 "$CTRL" "$CTRL/archive-operator"
cp -a "$MAP" "$CTRL/map.original"; cp -a "$SITE" "$CTRL/site.original"; cp -a "$BOT" "$CTRL/bot.original"
trap 'echo "PREVIEW PREPARE FAILED. Main route restored if changed. Candidate retained for diagnosis." >&2; systemctl disable --now goodluckcoin-stage28-preview >/dev/null 2>&1 || true; if test -e "$CTRL/routing-changed"; then cp -a "$CTRL/map.original" "$MAP"; cp -a "$CTRL/site.original" "$SITE"; nginx -t && systemctl reload nginx; fi; if test -e "$CTRL/bot-changed"; then cp -a "$CTRL/bot.original" "$BOT"; rm -f "$BD"; systemctl daemon-reload; systemctl restart glc-stage2-chatbot; fi' ERR
cp -a "$SRC"/{contracts,src,server,scripts,onchain-tests,public,package.json,tsconfig.json,vite.config.mjs,index.html,stake-bonus-test.mjs,deploy,README-STAGE28.md} "$DEST/"
ln -s "$BASE/node_modules" "$DEST/node_modules"
cd "$DEST"
"$NODE" scripts/build-stage2.mjs
"$NODE" --test --test-concurrency=1 onchain-tests/*.test.mjs stake-bonus-test.mjs server/*.test.mjs
GLC_STAGE26_OPERATOR_SEED_FILE="$CTRL/operator.seed" "$NODE" --env-file="$ENV" scripts/configure-stage26-operator.mjs | tee "$CTRL/preview.json"
NEW=$("$NODE" -p "JSON.parse(require('fs').readFileSync('$CTRL/preview.json','utf8')).vault")
"$NODE" --env-file="$ENV" deploy/write-preview-env.mjs "$NEWENV" "$NEW" "$P"
install -d -m 0700 "$CTRL/archives"
ln -s "$CTRL/archives" stage2-archives
command -v setfacl >/dev/null
PID=$(systemctl show -p MainPID --value glc-ton-storage)
test "$PID" -gt 0
SUID=$(awk '/^Uid:/{print $3}' "/proc/$PID/status")
if [ "$SUID" != 0 ]; then
 setfacl -m "u:$SUID:--x" "$CTRL"
 setfacl -m "u:$SUID:r-x" "$CTRL/archives"
 setfacl -d -m "u:$SUID:r-x" "$CTRL/archives"
fi
F=/var/www/goodluckcoin/GoodLuckCoin-stage2-fast/.env.stage2
if [ -f "$F" ]; then
 export VITE_GLC_BOT_USERNAME="$("$NODE" --env-file="$F" -p 'process.env.VITE_GLC_BOT_USERNAME||""')"
 export VITE_GLC_SUPPORT_USERNAME="$("$NODE" --env-file="$F" -p 'process.env.VITE_GLC_SUPPORT_USERNAME||""')"
fi
"$NODE" node_modules/typescript/bin/tsc --noEmit
VITE_GLC_STAGE25_VAULT="$NEW" VITE_GLC_STAGE2=true "$NODE" node_modules/vite/bin/vite.js build --outDir dist-stage2 --mode stage2
for spec in "goodluckcoin-stage28-preview server/stage2.mjs" "glc-stage28-maintenance scripts/run-stage25-maintenance.mjs --loop" "glc-stage28-keeper scripts/run-stage26-keeper.mjs" "glc-stage28-archive-operator scripts/run-stage26-keeper.mjs --archives-only"; do
 read -r U SCRIPT <<<"$spec"
 EX="$NODE $SCRIPT"
 if [ "$U" = glc-stage28-keeper ]; then EX="/usr/bin/flock -n $CTRL/runner.lock $EX"; fi
 if [ "$U" = glc-stage28-archive-operator ]; then EX="/usr/bin/flock -n $CTRL/archive-operator/runner.lock $EX"; fi
 cat > "/etc/systemd/system/$U.service" <<UNIT
[Unit]
Description=GLC Stage 2.8 Testnet $U
After=network-online.target
Wants=network-online.target
[Service]
WorkingDirectory=$DEST
EnvironmentFile=$NEWENV
ExecStart=$EX
Restart=on-failure
RestartSec=15
UMask=0077
NoNewPrivileges=true
[Install]
WantedBy=multi-user.target
UNIT
done
systemctl daemon-reload
systemctl enable --now goodluckcoin-stage28-preview
for i in $(seq 1 30); do
 if curl -fsS --max-time 2 "http://127.0.0.1:$P/healthz" > "$CTRL/health.json"; then break; fi
 sleep 2
done
python3 - "$NEW" "$CTRL/health.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[2]));assert d['ok'] and d['vault']==sys.argv[1]
PY
cp -a "$MAP" "$CTRL/map.new"; cp -a "$SITE" "$CTRL/site.new"
python3 deploy/preview-routing.py "$CTRL/map.new" "$CTRL/site.new" "$P" "$OLDPORT"
touch "$CTRL/routing-changed"
cp -a "$CTRL/map.new" "$MAP"; cp -a "$CTRL/site.new" "$SITE"
nginx -t; systemctl reload nginx
for i in $(seq 1 20); do
 if curl -fsS --max-time 10 -H 'Cookie: glc_stage25=7' https://stage2.45-139-78-68.sslip.io/healthz > "$CTRL/public-health.json" && python3 -c 'import json,sys;assert json.load(open(sys.argv[1]))["vault"]==sys.argv[2]' "$CTRL/public-health.json" "$NEW" 2>/dev/null; then break; fi
 sleep 3
done
python3 - "$NEW" "$CTRL/public-health.json" <<'PY'
import json,sys
assert json.load(open(sys.argv[2]))['vault']==sys.argv[1]
PY
# Add only an authenticated read target; notifications still use the original primary.
python3 deploy/preview-bot-target.py "$BOT" "$CTRL/bot.new.mjs"
"$NODE" --check "$CTRL/bot.new.mjs"
"$NODE" --input-type=module - "$CTRL/bot.new.mjs" "$NEW" "$P" "$OLDPORT" <<'JS'
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const [f,v,p,old]=process.argv.slice(2),{ledgerTarget,stage25Target}=await import(pathToFileURL(f));
const e={GLC_STAGE25_PRIMARY_VAULT:'0:cd31cf73cb03d92b8cd3919ea5224e90a042757a1e5808db51e829016585a6fb',GLC_STAGE25_PRIMARY_PORT:old,GLC_STAGE28_PREVIEW_VAULT:v,GLC_STAGE28_PREVIEW_PORT:p};
assert.equal(stage25Target(e).port,Number(old));
assert.equal(ledgerTarget(v,e).url.port,p);
assert.throws(()=>ledgerTarget('0:'+'a'.repeat(64),e));
JS
touch "$CTRL/bot-changed"
mkdir -p "$(dirname "$BD")"
cat > "$BD" <<UNIT
[Service]
Environment=GLC_STAGE28_PREVIEW_VAULT=$NEW
Environment=GLC_STAGE28_PREVIEW_PORT=$P
UNIT
chmod 644 "$BD"
# Keep original owner/mode.
cat "$CTRL/bot.new.mjs" > "$BOT"
systemctl daemon-reload
systemctl restart glc-stage2-chatbot
systemctl is-active --quiet glc-stage2-chatbot
curl -fsS --max-time 10 https://stage2.45-139-78-68.sslip.io/healthz > "$CTRL/old-health.json"
python3 - "$CTRL/old-health.json" <<'PYHEALTH'
import json,sys
assert json.load(open(sys.argv[1]))['vault']=='0:cd31cf73cb03d92b8cd3919ea5224e90a042757a1e5808db51e829016585a6fb'
PYHEALTH
touch "$CTRL/prepared"
trap - ERR
echo "PREVIEW READY — https://stage2.45-139-78-68.sslip.io/stage28-preview"
echo "Vault: $NEW. Deploy, bind and fund 10000 test GLC manually, then --start-test."
echo "Old main target and balances unchanged; bot restarted only to add preview ledger route. Do not switch until live test and old-claims checks pass."
