#!/usr/bin/env bash
# Run only on the authorized test machine. Never run the Note application deploy targets.
set -euo pipefail
umask 027
root=/data/zhangxuetan/folio
conf="$root/shared/secrets/test.yaml"
[[ -f "$root/.folio" && -f "$conf" && "$EUID" = 0 ]]
exec 8>"$root/shared/release.lock"
flock -n 8 || { echo "Folio deployment already running" >&2; exit 1; }
revision=${1:?revision required}
[[ "$revision" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$ ]]
release="$root/releases/$revision"
[[ "$(realpath -m "$release")" == "$release" ]]
before=$(readlink -f "$root/current" || :)
first=0
switch_to() {
  local dir=$1
  [[ "$dir" == "$root"/releases/* && -d "$dir" && -x "$dir/bin/folio" ]]
  ln -s "$dir" "$root/.folio-link-$$"
  mv -Tf "$root/.folio-link-$$" "$root/current"
}
verify(){
  local i=0
  for ((i=0; i<16; ++i)); do
    if curl --silent --fail --max-time 3 http://127.0.0.1:18674/folio/api/v1/health | grep -q '"service":"folio"' &&
      systemctl is-active --quiet folio-worker && systemctl is-active --quiet folio-api; then return 0; fi
    sleep 1
  done
  return 1
}
revert(){
  trap - ERR
  if [[ -n "$before" && "$before" == "$root"/releases/* && -d "$before" ]]; then
    switch_to "$before"
    for unit in folio-api folio-worker; do
      install -m 644 "$before/deploy/$unit.service" /etc/systemd/system/
    done
    systemctl daemon-reload
    systemctl restart folio-api
    systemctl restart folio-worker
  elif (( first )); then
    systemctl stop folio-worker || :
    systemctl stop folio-api || :
  fi
  echo "Folio release halted; database downgrade not attempted" >&2
  exit 1
}
if [[ ${2:-} != rollback ]]; then
  [[ ! -e "$release" && -f "$root/staging/$revision.tar.gz" ]]
  cd "$root/staging"
  sha256sum -c "$revision.sha256"
  install -d -o root -g folio -m 750 "$release"
  tar --extract --gzip --file="$revision.tar.gz" --directory="$release" --no-same-owner --no-same-permissions
  cd "$release"
  [[ -f web/index.html && -f deploy/folio-worker.service && -f deploy/folio-api.service && -f bin/folio ]]
  if [[ -n $(find . -type l -print -quit) ]]; then echo "unexpected link in artifact" >&2; exit 1; fi
  chgrp -R folio "$release"
  chmod -R u=rwX,g=rX,o= "$release"
  chmod 750 bin/folio
  runuser -u folio -- bin/folio check -config "$conf"
  # Migrate only the isolated Folio schema. Older binaries require additive migrations.
  runuser -u folio -- bin/folio migrate -config "$conf"
fi
cd "$release"
[[ -f web/index.html && -x bin/folio ]]
if [[ ! -L "$root/current" ]]; then
  [[ -z "$(ss -Hltn 'sport = :18674')" ]]
  first=1
fi
trap revert ERR
switch_to "$release"
for unit in folio-api folio-worker; do
  install -m 644 "$release/deploy/$unit.service" /etc/systemd/system/
done
systemctl daemon-reload
systemctl enable --quiet folio-api folio-worker
systemctl restart folio-api
systemctl restart folio-worker
verify
trap - ERR
echo "Folio release ready: $revision"
