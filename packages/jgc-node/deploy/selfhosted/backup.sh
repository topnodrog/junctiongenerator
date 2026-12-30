#!/usr/bin/env bash
# Only chain recovery data belongs in this private archive.
set -euo pipefail
umask 077
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dest="${1:-/var/backups/jgc}"
id="$(docker compose --env-file "$here/.env" -f "$here/compose.seed.yml" ps --status running -q node)"
[[ "$id" =~ ^[0-9a-f]{12,64}$ ]] || { echo "Expected one running seed." >&2; exit 2; }
image="$(docker inspect --format '{{.Image}}' "$id")"

# Without the active marker, the launcher archives a restored chain on startup.
marker="$(docker exec "$id" sh -ec '
  if [ -n "$JGC_RESET_TO_GENESIS" ]; then
    printf ".reset-%sto-%s.done" "${JGC_RESET_ID:+$JGC_RESET_ID-}" "$JGC_RESET_TO_GENESIS"
  fi')"
[[ -z "$marker" || "$marker" =~ ^\.reset-([A-Za-z0-9][A-Za-z0-9._-]{0,79}-)?to-[0-9a-f]{64}\.done$ ]] || exit 2

mkdir -p -- "$dest"
dir="$(mktemp -d -- "$dest/jgc-seed-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
cd -- "$dir"
resume() {
  trap - EXIT
  docker unpause "$id" >/dev/null || { echo "Failed to resume the seed. Check it immediately." >&2; exit 1; }
}
docker pause "$id" >/dev/null
trap resume EXIT
docker run --rm --pull never --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --volumes-from "$id:ro" --entrypoint sh "$image" -ec '
    cd /data
    for f do
      [ -f "$f" ] && [ -s "$f" ] && [ ! -L "$f" ] && [ "$(stat -c %h "$f")" = 1 ] || exit 1
    done
    exec tar -cf - -- "$@"
  ' sh storage-manifest.json blocks.dat audits.json ${marker:+"$marker"} | gzip -1 > chain.partial
resume
tar -tzf chain.partial >/dev/null
mv chain.partial chain.tar.gz
sha256sum chain.tar.gz > SHA256SUMS
echo "Backup ready in $dir. Verify the checksum and rehearse a private restore."
