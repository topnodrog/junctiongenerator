#!/usr/bin/env bash
# Back up only the running node's chain data. Never copy participant keys or logs.
set -euo pipefail
umask 077
source "$(dirname "${BASH_SOURCE[0]}")/seed-config.sh"
dest="${1:-/var/backups/jgc}"
mkdir -p -- "$dest"
id="$(docker compose --env-file "$ENV_FILE" -f "$HERE/compose.seed.yml" ps --status running -q node)"
[[ "$id" =~ ^[0-9a-f]{12,64}$ ]] || { echo "Expected one running seed node." >&2; exit 2; }
image="$(docker inspect -f '{{.Image}}' "$id")"
[[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 2
dir="$(mktemp -d -- "$dest/jgc-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")"
cd "$dir"

resume() {
  trap - EXIT
  docker unpause "$id" >/dev/null || { echo "Failed to resume the seed. Check it immediately." >&2; exit 1; }
}
docker pause "$id" >/dev/null
trap resume EXIT
# Use the exact running image and its mounts, even under a custom Compose project.
docker run --rm --pull never --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --volumes-from "$id:ro" --entrypoint sh "$image" -ec '
    cd /data
    set -- storage-manifest.json blocks.dat audits.json
    if [ -e chainstate.snapshot ]; then set -- "$@" chainstate.snapshot; fi
    for f do
      [ -f "$f" ] && [ -s "$f" ] && [ ! -L "$f" ] || exit 1
    done
    exec tar -cf - -- "$@"
  ' | gzip -1 > chain.partial
resume
tar -tzf chain.partial >/dev/null
mv chain.partial chain.tar.gz
sha256sum chain.tar.gz > SHA256SUMS
echo "Chain backup ready in ${dir##*/}. Verify the checksum and rehearse an isolated restore."
