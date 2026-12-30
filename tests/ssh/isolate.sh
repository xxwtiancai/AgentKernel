#!/usr/bin/env bash
set -euo pipefail
umask 022
[[ ${GITHUB_ACTIONS:-} == true && $$ == 1 && $(id -u) == 0 ]]
fixture=$1
node=$2
uid=$3
gid=$4
out=$5
[[ "$uid" -gt 0 && "$uid" != 42173 && "$node" == /opt/hostedtoolcache/node/*/x64/bin/node ]]
mount --make-rprivate /
mount -t tmpfs -o size=640m,nosuid,mode=755 tmpfs /run
mkdir -m 0755 /run/sshd
ip link set lo up
[[ $(ip -o link show | wc -l) == 1 ]]
if getent passwd akjob || getent passwd 42173 || getent group akjob || getent group 42173; then
  echo 'Fixture account collision' >&2
  exit 1
fi
# This account exists only in the private mount namespace.
cat /etc/passwd > /run/passwd
cat /etc/group > /run/group
echo 'akjob:x:42173:42173:AgentKernel test:/work:/bin/sh' >> /run/passwd
echo 'akjob:x:42173:' >> /run/group
mount --bind /run/passwd /etc/passwd
mount --bind /run/group /etc/group
[[ $(id -u akjob) == 42173 ]]
key=/run/server
ssh-keygen -q -t ed25519 -N '' -C fixture -f "$key"
printf 'restrict ' > /run/authorized
cat "$fixture/keys/client.pub" >> /run/authorized
for name in hosts wrong; do
  file=$key.pub
  if [[ $name == wrong ]]; then file=$fixture/keys/client.pub; fi
  awk '{print "[127.0.0.1]:22432", $1, $2}' "$file" > "/run/$name"
  install -o "$uid" -g "$gid" -m 0600 "/run/$name" "$fixture/keys/$name"
done

jail=/run/agentkernel
mkdir -p "$jail"/{bin,usr/bin,dev,app,work}
install -m 0755 /bin/dash "$jail/bin/sh"
install -m 0755 /usr/bin/env "$jail/usr/bin/env"
install -m 0755 "$node" "$jail/usr/bin/node"
ldd "$node" /bin/dash /usr/bin/env | awk '{for(i=1;i<=NF;i++) if ($i ~ /^\// && $i !~ /:$/) print $i}' | sort -u > /run/libs
test -s /run/libs
while read -r library; do
  [[ $library == /lib*/* || $library == /usr/lib*/* ]]
  install -D -m 0755 "$library" "$jail$library"
done < /run/libs
for device in null urandom random; do
  touch "$jail/dev/$device"
  mount --bind "/dev/$device" "$jail/dev/$device"
done
cp -R "$fixture/app"/{node_modules,worker.mjs,work.mjs} "$jail/app/"
chmod -R a+rX,go-w "$jail/app"
chown 42173:42173 "$jail/work"
chmod 0700 "$jail/work"
cat > "$jail/app/start" <<'BOOT'
set -eu
[ "$SSH_ORIGINAL_COMMAND" = agentkernel-inbox-v1 ]
cd /work
umask 077
ulimit -c 0
ulimit -n 64
ulimit -t 15
ulimit -f 16384
exec /usr/bin/env -i HOME=/work PATH=/usr/bin:/bin /usr/bin/node --permission \
  --allow-fs-read=/app --allow-fs-read=/work --allow-fs-write=/work --no-warnings /app/worker.mjs 2>>/work/worker.err
BOOT
cat > /run/config <<'CONFIG'
Port 22432
ListenAddress 127.0.0.1
AddressFamily inet
HostKey /run/server
PidFile /run/server.pid
AuthorizedKeysFile /run/authorized
AllowUsers akjob
ChrootDirectory /run/agentkernel
ForceCommand /bin/sh /app/start
UsePAM no
UseDNS no
StrictModes yes
DisableForwarding yes
PermitTunnel no
PermitRootLogin no
PermitTTY no
PermitUserRC no
PermitUserEnvironment no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
LogLevel ERROR
CONFIG
/usr/sbin/sshd -t -f /run/config
/usr/sbin/sshd -D -e -f /run/config &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true' EXIT
for _ in {1..100}; do
  kill -0 "$daemon"
  if [[ -s /run/server.pid ]]; then break; fi
  sleep 0.05
done
[[ $(cat /run/server.pid) == "$daemon" ]]
cd "$fixture/app"
status=0
setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs \
  /usr/bin/env -i PATH=/usr/bin:/bin HOME="$fixture" GITHUB_ACTIONS=true CI=true \
  /usr/bin/time -o "$out/ssh.time" -f 'seconds=%e maxRSSKiB=%M exit=%x' \
  timeout -k 5s 240s "$node" client.mjs "$fixture/keys" "$out/receipts.jsonl" || status=$?
kill -0 "$daemon"
if ((status)); then
  if [[ -f "$jail/work/worker.err" && ! -L "$jail/work/worker.err" ]]; then
    grep -Eo '(ERR_[A-Z_]+|[A-Za-z]+Error|[A-Z_]+:|/[a-z]+/[a-z-]+\.m?js:[0-9]+)' "$jail/work/worker.err" | head -30 || true
  fi
  exit "$status"
fi
for file in effects.jsonl race-effects.jsonl normal.tsv {lost,before,during}-{1,2,3}.tsv; do
  [[ -f $jail/work/$file && ! -L $jail/work/$file ]]
  install -o "$uid" -g "$gid" -m 0600 "$jail/work/$file" "$out/$file"
done
