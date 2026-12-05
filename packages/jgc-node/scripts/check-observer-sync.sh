#!/usr/bin/env bash
# Run from packages/jgc-node after npm ci and npm run build.
set -euo pipefail
: "${JGTC_TEST_SEED:?set a coordinated WSS seed}"
[[ "$JGTC_TEST_SEED" == wss://* && "${JGTC_TEST_HEIGHT:-}" =~ ^[1-9][0-9]*$ && "${JGTC_TEST_HASH:-}" =~ ^[0-9a-f]{64}$ ]] || exit 2

scratch=$(mktemp -d)
pid=
stop_node() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" || true
    pid=
  fi
}
cleanup() {
  stop_node
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

check_phase() {
  local phase=$1 peers=$2 limit=$3 status_url="" status height explorer last_report=-1
  shift 3
  env -i PATH="$PATH" HOME="$scratch" node dist/scripts/testnet-node.js \
    --seed-only --host 127.0.0.1 --port 0 --status-host 127.0.0.1 --status-port 0 \
    --datadir "$scratch/data" "$@" >"$scratch/node.log" 2>&1 &
  pid=$!
  local deadline=$((SECONDS + limit))
  while (( SECONDS < deadline )); do
    kill -0 "$pid" 2>/dev/null || { echo "$phase: observer exited"; return 1; }
    if [[ -z "$status_url" ]]; then
      status_url=$(sed -n 's|^\[testnet\] status: *\(http://127\.0\.0\.1:[0-9]*/status\)$|\1|p' "$scratch/node.log")
    fi
    if [[ -n "$status_url" ]] && status=$(curl -fsS --max-time 5 "$status_url"); then
      jq -e '.role == "back-checker" and .participating == false and .producer.enabled == false and .address == null' <<<"$status" >/dev/null
      height=$(jq -er '.height' <<<"$status")
      if (( height / 500 != last_report )); then
        echo "$phase: height $height"
        last_report=$((height / 500))
      fi
      if (( height >= JGTC_TEST_HEIGHT )) && jq -e --argjson peers "$peers" '.peerCount == $peers' <<<"$status" >/dev/null; then
        explorer=$(curl -fsS --max-time 10 "${status_url%/status}/explorer")
        jq -e --arg hash "$JGTC_TEST_HASH" --argjson height "$JGTC_TEST_HEIGHT" \
          'any(.recentBlocks[]; .height == $height and .hash == $hash)' <<<"$explorer" >/dev/null
        if grep -q 'Peer guard rejected' "$scratch/node.log"; then echo "$phase: peer guard rejection"; return 1; fi
        echo "$phase: confirmed checkpoint $JGTC_TEST_HEIGHT $JGTC_TEST_HASH with $peers peer(s)"
        stop_node
        return 0
      fi
    fi
    sleep 2
  done
  echo "$phase timed out"
  return 1
}

check_phase 'Fresh sync' 1 2100 --seed "$JGTC_TEST_SEED"
check_phase 'Offline restart' 0 180
check_phase 'Reconnect' 1 180 --seed "$JGTC_TEST_SEED"
