# Read the seed kit's simple KEY=value format without executing .env as shell code.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HERE/.env"
invalid() { echo "Invalid seed configuration. Check env.example and use plain values." >&2; exit 2; }
[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || invalid
unset JGC_SEED_HOSTNAME JGC_ADVERTISE_URL JGC_SEEDS JGC_ACME_EMAIL
export JGC_PARTICIPATE=false JGC_PRODUCE=false
declare -A seen=()
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  [[ "$line" =~ ^(JGC_SEED_HOSTNAME|JGC_ACME_EMAIL|JGC_ADVERTISE_URL|JGC_SEEDS|JGC_PRODUCE|JGC_PARTICIPATE)=([a-zA-Z0-9_.,:@+/-]*)$ ]] || invalid
  key="${BASH_REMATCH[1]}"
  [[ -z "${seen[$key]:-}" ]] || invalid
  seen[$key]=1
  export "$line"
done < "$ENV_FILE"

host="${JGC_SEED_HOSTNAME:-}"
[[ "$host" =~ ^([a-zA-Z0-9][a-zA-Z0-9-]*\.)+[a-zA-Z][a-zA-Z0-9-]*$ ]] || invalid
[[ "${JGC_ADVERTISE_URL:-}" == "wss://$host" || "${JGC_ADVERTISE_URL:-}" == "wss://$host/"* ]] || invalid
[[ "$JGC_ADVERTISE_URL" != *[@,]* ]] || invalid
[[ "${JGC_ACME_EMAIL:-}" =~ ^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+$ ]] || invalid
[[ -v JGC_SEEDS && "$JGC_SEEDS" != *, ]] || invalid
for flag in "$JGC_PRODUCE" "$JGC_PARTICIPATE"; do
  [[ "$flag" == true || "$flag" == false ]] || invalid
done
IFS=',' read -ra seeds <<< "$JGC_SEEDS"
for seed in "${seeds[@]}"; do
  [[ "$seed" =~ ^wss://[a-zA-Z0-9.-]+(:[0-9]+)?(/[a-zA-Z0-9_./-]*)?$ ]] || invalid
done
