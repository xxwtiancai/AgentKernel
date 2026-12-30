#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.16.0 ]]
: "${HOST_SRC:?}" "${OUT:?}" "${KERNEL_TGZ:?}" "${RUNNER_TEMP:?}"
here=$(cd "$(dirname "$0")" && pwd)
host=45e16b0b7e6ab5f51d3eb2784b25d0cab395990c
[[ $(git -C "$HOST_SRC" rev-parse HEAD) == "$host" ]]
work=$(mktemp -d "$RUNNER_TEMP/collaboration.XXXXXXXX")
mkdir -p "$work"/{host,consumer,clients,home/.codex} "$OUT"
git -C "$HOST_SRC" archive "$host" | tar x -C "$work/host"
shared=$here/../managed
old=c0accf5796c054f3c5a7efb20db2e85ea9af049e
[[ $(git -C "$HISTORICAL" rev-parse HEAD) == "$old" ]]
src=packages/server/src/server/agent
frozen=$HISTORICAL/$src/agent-messages/delivery.ts
node --test "$here/grouping/index.test.mjs" "$here/messages.test.mjs" "$here/claude/receipt.test.mjs" "$shared/tool/meter.test.mjs" | tee "$OUT/controls.tap"
node "$here/grouping/verify.mjs" "$frozen" "$HOST_SRC/$src/agent-messages/delivery.ts" \
  "$HOST_SRC/$src/agent-prompt.ts" "$HISTORICAL/LICENSE" | tee "$OUT/grouping.json"
cd "$work/host"
{
  echo "$host"
  node -p 'process.versions'
  sha256sum package-lock.json LICENSE "$KERNEL_TGZ" "$here"/*.{mjs,sh} "$here"/{grouping,claude}/*.mjs "$shared/tool/"{meter.mjs,serve-model.sh,prepare-model.sh}
  sha256sum -c <<'HASHES'
9c75f05eef8eb08ab83619173da1773b03418003231c745d699626b427be035a  packages/server/src/server/agent/providers/codex-app-server-agent.ts
770bccb4a6346364ae430762663fadcd2fb6e4b453ee8f9508a3668a75c4f149  packages/server/src/server/agent/providers/codex/app-server-transport.ts
ccdb91c41d12beb6f00bb4bceec496f0d314cce36656c02d445421341f62702f  packages/server/src/server/websocket-server.ts
1ef4065b85dc3bd28c01789079c1b933685ac439fbaced43c7ad2ed30d2fcbeb  packages/server/src/server/session.ts
aaa02e9e993d4792faa6e8d54b298e53e0a28793250ca0c0d54f530ef3d2e98d  packages/server/src/server/agent/agent-messages/delivery.ts
HASHES
} | tee "$OUT/tools.txt"
git apply --check "$shared/codex-input/forward.patch"
git apply "$shared/codex-input/forward.patch"
(
  cd "$work/consumer"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  npm install --offline --ignore-scripts --no-audit --no-fund --no-save "$KERNEL_TGZ"
)
(
  cd "$work/clients"
  npm install --no-audit --no-fund --no-save @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.150
)
export PATH="$work/clients/node_modules/.bin:$PATH"
codex --version | tee "$OUT/client.txt"
grep -Fq '0.180.0' "$OUT/client.txt"
claude --version | tee "$OUT/claude.txt"
grep -Fq '2.1.150' "$OUT/claude.txt"
sha256sum "$work/clients/node_modules/.package-lock.json" >> "$OUT/tools.txt"
npm ci --ignore-scripts --no-fund --no-audit --include-workspace-root \
  --workspace=@getpaseo/server --workspace=@getpaseo/cli --workspace=@getpaseo/builtin-plugins
npm run build:server-deps
cd packages/server
mkdir -p node_modules managed/receipts
ln -s "$work/consumer/node_modules/agentkernel-scheduler" node_modules/agentkernel-scheduler
bash "$shared/review/package.sh" "$work/consumer/node_modules" "$OUT"
echo "2186c2031db8fda287e1339506a6985e98f168db514e341d2e7efdc9c68d0515  $OUT/ak-review-0.2.0-g2a.1.tar.gz" | sha256sum -c
tar xzf "$OUT/ak-review-0.2.0-g2a.1.tar.gz" -C managed
node "$shared/codex-input/instrument.mjs"
node "$here/claude/attach.mjs"
sha256sum src/server/agent/providers/claude/agent.ts >> "$OUT/tools.txt"
