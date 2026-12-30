#!/usr/bin/env bash
# All four jobs check the same source snapshot before switching to host-specific tooling.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == Linux && $(node --version) == v24.14.0 ]]
: "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"
revision=e6d1680586cb13cfec089528dcca1549ffeae16e
digest=bed1a79797572b022c7667e36ad30b72ce0240e3b5cdd48ce87bc36de565aefd
dir=$(mktemp -d "$RUNNER_TEMP/host-sdk.XXXXXXXX")
(umask 022; git archive "$revision" | tar xf - -C "$dir")
cd "$dir"
file=$(npm pack --silent --ignore-scripts)
[[ $file == agentkernel-scheduler-0.2.0-g5.39.tgz ]]
echo "$digest  $file" | sha256sum -c
echo "KERNEL_TGZ=$dir/$file" >> "$GITHUB_ENV"
