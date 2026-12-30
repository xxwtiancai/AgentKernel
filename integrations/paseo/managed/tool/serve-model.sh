#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# -ge 3 && $EUID != 0 && $(uname -sm) == 'Linux x86_64' ]]
grep -qx 'ID=ubuntu' /etc/os-release
grep -qx 'VERSION_ID="24.04"' /etc/os-release
ip -j link show | jq -e 'length == 1 and .[0].ifname == "lo" and (.[0].flags | index("UP") != null)' >/dev/null
root=$(realpath "$1")
out=$(realpath "$2")
shift 2
(cd "$root" && sha256sum --quiet -c verified.sha256)
[[ $(df -B1 --output=avail "$root" | tail -1) -gt 2147483648 ]]

model=qwen3:4b-instruct-2507-q4_K_M
digest=0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0
host=127.0.0.1:11434
server=
job=
cleanup() {
  trap - EXIT INT TERM HUP
  if [[ $job ]]; then
    kill -TERM "$job" 2>/dev/null || true
    wait "$job" 2>/dev/null || true
  fi
  if [[ $server ]]; then
    kill -TERM -- "-$server" 2>/dev/null || true
    for i in {1..40}; do
      kill -0 -- "-$server" 2>/dev/null || break
      sleep .1
    done
    kill -KILL -- "-$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

setsid env -i HOME="$root/home" PATH=/usr/bin:/bin OLLAMA_HOST="$host" OLLAMA_NO_CLOUD=1 \
  OLLAMA_MODELS="$root/store" OLLAMA_CONTEXT_LENGTH=32768 OLLAMA_NUM_PARALLEL=1 \
  OLLAMA_KEEP_ALIVE=20m "$root/bin/ollama" serve >"$root/serve.log" 2>&1 &
server=$!
timeout 30s curl --noproxy '*' --fail --silent --show-error --retry 28 --retry-delay 1 \
  --retry-connrefused --max-time 2 "http://$host/api/version" -o "$out/model-version.json"
kill -0 "$server"
jq -e '.version == "0.40.26"' "$out/model-version.json" >/dev/null
curl --noproxy '*' -fsS --max-time 10 "http://$host/api/tags" | jq -e --arg model "$model" --arg digest "$digest" '
  [.models[] | select(.name == $model and .digest == $digest)] |
  if length == 1 then .[0] | {name, digest, size, details, contextLimit: 32768, cloud: false}
  else error("The pinned Qwen model is unavailable") end
' > "$out/model-ready.json"

timeout --kill-after=8s 1200s "$@" &
job=$!
status=0
wait "$job" || status=$?
job=
kill -0 "$server"
exit "$status"
