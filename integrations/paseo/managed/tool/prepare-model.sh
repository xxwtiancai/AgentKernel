#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 2 && ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(uname -m) == x86_64 ]]
grep -qx 'ID=ubuntu' /etc/os-release
grep -qx 'VERSION_ID="24.04"' /etc/os-release
mkdir -p "$1" "$2"
root=$(realpath "$1")
out=$(realpath "$2")
[[ $root == "$(realpath "${RUNNER_TEMP:?}")/"* && $root != "$out" ]]
cd "$root"

release=https://github.com/ollama/ollama/releases/download/v0.40.26/ollama-linux-amd64.tar.zst
archive=af4d3fd9162092b20626fcf1c28903d45fffe4b32a58a10343121467122a802d
registry=https://registry.ollama.ai/v2/library/qwen3
tag=4b-instruct-2507-q4_K_M
manifest=0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0
license=https://raw.githubusercontent.com/ollama/ollama/e26e8ad74e547a85e3c723c7410cee2ffe87cedf/LICENSE
store=store/manifests/registry.ollama.ai/library/qwen3
mkdir -p "$store" store/blobs home
{
  printf 'Ollama v0.40.26 MIT %s\n%s\n' "$release" "$license"
  printf 'qwen3:%s Apache-2.0 %s/manifests/%s\n' "$tag" "$registry" "$tag"
  echo 'https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507'
  df -B1 .
  grep 'MemAvailable:' /proc/meminfo
} > "$out/model-sources.txt"

space() {
  local available
  available=$(df -B1 --output=avail . | tail -1)
  if (( available < $1 + 2147483648 )); then
    echo "Insufficient temporary storage after reserving 2 GiB" >&2
    exit 1
  fi
}

fetch() {
  local url=$1 file=$2 hash=$3 limit=$4
  if [[ ! -f $file ]] || ! echo "$hash  $file" | sha256sum --status -c -; then
    space "$limit"
    local left=$((840 - SECONDS))
    (( left > 0 ))
    timeout -k 5s "${left}s" curl --proto '=https' --proto-redir '=https' -fsSL \
      --retry 2 --retry-all-errors --connect-timeout 20 --max-time 360 --max-filesize "$limit" \
      "$url" -o "$file.partial"
    echo "$hash  $file.partial" | sha256sum -c -
    mv "$file.partial" "$file"
  fi
  printf '%s  %s\n' "$hash" "$file" >> "$out/model-sources.txt"
}

fetch "$license" "$out/ollama-license.txt" 5934ed2ce0d15154bcdb9c85203210abac0da4314af34081e36df4599f90b226 4096
fetch "$registry/manifests/$tag" "$store/$tag" "$manifest" 65536
cp "$store/$tag" "$out/model-manifest.json"
jq -er '(.config, .layers[]) | [.digest, .size, .mediaType] | @tsv' "$store/$tag" > "$out/model-layers.tsv"
while IFS=$'\t' read -r digest bytes type; do
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ && $bytes =~ ^[1-9][0-9]*$ ]]
  blob=store/blobs/${digest/:/-}
  fetch "$registry/blobs/$digest" "$blob" "${digest#sha256:}" "$bytes"
  [[ $(stat -c %s "$blob") == "$bytes" ]]
  if [[ $type == application/vnd.ollama.image.license ]]; then
    cp "$blob" "$out/qwen-license.txt"
  fi
done < "$out/model-layers.tsv"
grep -q 'Apache License' "$out/qwen-license.txt"
space $((1757318934 + 1073741824))
fetch "$release" ollama.tar.zst "$archive" 1757318934
tar --zstd --no-same-owner -xf ollama.tar.zst --exclude='*cuda*' --exclude='*rocm*' --exclude='*vulkan*'
[[ -x bin/ollama ]]
rm ollama.tar.zst
space 0
sha256sum bin/ollama "$store/$tag" store/blobs/* > verified.sha256
cp verified.sha256 "$out/model-installed.sha256"
printf 'prepareSeconds=%s\n' "$SECONDS" >> "$out/model-sources.txt"
