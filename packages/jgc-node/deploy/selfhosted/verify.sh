#!/usr/bin/env bash
# Check the public edge. Never print operator addresses, bodies or raw network errors.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/seed-config.sh"
base="https://$host"

check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS  $label"; else echo "FAIL  $label" >&2; return 1; fi
}

request() { curl -q --noproxy '*' --silent --max-time 6 --output /dev/null "$@"; }
status_is() {
  local want="$1" got; shift
  got="$(request --write-out '%{http_code}' "$@")" || return 1
  [[ "$got" == "$want" ]]
}

upgrade() {
  local key status rc=0
  key="$(openssl rand -base64 16)" || return 1
  status="$(request --http1.1 --write-out '%{http_code}' --header 'Connection: Upgrade' \
    --header 'Upgrade: websocket' --header 'Sec-WebSocket-Version: 13' \
    --header "Sec-WebSocket-Key: $key" "https://${JGC_ADVERTISE_URL#wss://}")" || rc=$?
  # curl may time out waiting for the upgraded connection to close.
  [[ "$status" == 101 && ("$rc" == 0 || "$rc" == 28) ]]
}

closed_port() {
  local connected rc=0
  connected="$(request --write-out '%{remote_ip}' "http://$host:$1/")" || rc=$?
  [[ -z "$connected" && ( "$rc" == 7 || "$rc" == 28 ) ]]
}

certificate() {
  timeout 10 openssl s_client -connect "$host:443" -servername "$host" -verify_return_error \
    -verify_hostname "$host" </dev/null | openssl x509 -noout -checkend 1209600
}

check "testnet identity, health and supply flag" node "$HERE/monitor.mjs" --seeds "$JGC_ADVERTISE_URL"
check "advertised WebSocket upgrade" upgrade
for path in status balance metrics; do check "private /$path" status_is 404 "$base/$path"; done
for port in 7777 7778 19444; do check "closed port $port" closed_port "$port"; done
check "foreign origin rejected" status_is 403 --header 'Origin: https://other.example' "$base/healthz"
check "certificate valid for at least 14 days" certificate
if [[ -f "$HERE/inventory.json" ]]; then
  node "$HERE/monitor.mjs" --inventory "$HERE/inventory.json"
fi
