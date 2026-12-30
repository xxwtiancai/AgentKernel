#!/usr/bin/env bash
# Sourced by the hosted jobs. Each client gets a separate temporary installation.
install_agentkernel_client() {
  local CLIENT=$1 client_dir=$2 url
  mkdir -p "$client_dir"
  cd "$client_dir"
  case "$CLIENT" in
    pi)
      npm install --no-save --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.12.0
      jq -e '.packages["node_modules/@earendil-works/pi-coding-agent"] |
        .version == "1.12.0" and .license == "MIT" and
        .integrity == "sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ=="' \
        node_modules/.package-lock.json
      sha256sum node_modules/.package-lock.json >> "$OUT/inputs.txt"
      binary=$client_dir/node_modules/.bin/pi
      version=1.12.0
      ;;
    opencode)
      url=https://github.com/anomalyco/opencode/releases/download/v2.7.0/opencode-linux-x64.tar.gz
      curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 20 --max-time 200 \
        --max-filesize 536870912 "$url" -o client.tar.gz
      echo 'da3079ad0a80fa2c4c751ac5a14e1d6f7877f2529cbc417a039fe563e7171c60  client.tar.gz' | sha256sum -c -
      tar --no-same-owner -xzf client.tar.gz
      binary=$client_dir/opencode
      version=2.7.0
      ;;
    *) exit 1 ;;
  esac
  test -x "$binary"
  sha256sum "$binary" >> "$OUT/inputs.txt"
}
