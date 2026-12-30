#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
out="$RUNNER_TEMP/out"
mkdir "$out/candidate" "$RUNNER_TEMP/candidate"
git diff --exit-code 9a10040c5d9e6c5515bd785fa19387a348af5690 -- tests/cost/b1/{contract.mjs,baseline.test.mjs,native}
npm pack --ignore-scripts --json --pack-destination "$out/candidate" > "$out/candidate/package.json.log"
(cd "$out/candidate" && sha256sum *.tgz > SHA256SUMS)
node --test tests/cost/b1/effects.test.mjs | tee "$out/effects.tap"
cp -R tests/cost/b1/{candidate,contract.mjs,candidate.test.mjs,paired.mjs,effects.mjs} "$RUNNER_TEMP/candidate"
cp tests/cost/b1/{paired,effects}.mjs "$RUNNER_TEMP/app"
cp -R tests/cost/b1/supplement "$RUNNER_TEMP/app/"
cp -R tests/cost/b1/supplement "$RUNNER_TEMP/candidate/"
(
  cd "$RUNNER_TEMP/app"
  mkdir "$out/gaps"
  B1_OUT="$out/gaps" node --input-type=module <<'JS'
import { open } from "./native/index.mjs";
import { verifyOriginalGaps } from "./supplement/contract.mjs";
await verifyOriginalGaps(open, process.env.B1_OUT);
JS
  git apply --check supplement/native.patch
  git apply supplement/native.patch
  cp native/index.mjs "$out/native.mjs"
  export B1_OUT="$out/updated"
  node --test --test-timeout=45000 baseline.test.mjs | tee "$out/updated.tap"
)
(
  cd "$RUNNER_TEMP/candidate"
  dest="$out/candidate"
  printf '%s\n' '{"private":true,"type":"module"}' >package.json
  /usr/bin/time -o "$dest/install.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
    npm install --ignore-scripts --no-audit --no-fund --offline "$dest"/*.tgz
  npm ls --all > "$dest/dependencies.txt"
  cp package*.json "$dest"
  export B1_OUT="$dest/traces"
  node --test --test-timeout=45000 candidate.test.mjs | tee "$dest/candidate.tap"
)
for i in {1..6}; do
  order=(native candidate)
  if (( i % 2 == 0 )); then order=(candidate native); fi
  for arm in "${order[@]}"; do
    root=$RUNNER_TEMP/app
    if [[ "$arm" == candidate ]]; then root=$RUNNER_TEMP/candidate; fi
    /usr/bin/time -o "$out/$arm-$i.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
      node "$root/paired.mjs" "$arm" "$out/$arm-$i" > "$out/$arm-$i.jsonl"
  done
done
cd tests/cost/b1
node compare.mjs "$out" | tee "$out/verdict.json"
