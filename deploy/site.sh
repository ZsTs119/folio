#!/usr/bin/env bash
# Install the Folio listener without altering Note's site file or restarting Note.
set -euo pipefail
root=/data/zhangxuetan/folio
[[ $EUID == 0 && -f "$root/.folio" ]]
cd /etc/caddy
[[ -f Caddyfile && ! -L Caddyfile && ! -L folio-test.caddy ]]
exec 9>"$root/shared/site.lock"
flock -n 9
curl -fsS --max-time 4 http://127.0.0.1:18674/folio/api/v1/health | grep -q '"service":"folio"'
backup="$root/staging/caddy-$(date -u +%s)-$$"
install -d -m 700 "$backup"
cp -p Caddyfile "$backup/original"
cp -p Caddyfile "$backup/main"
if [[ -f folio-test.caddy ]]; then
  grep -q '^# Folio' folio-test.caddy
  cp -p folio-test.caddy "$backup/site"
else
  [[ -z "$(ss -Hltn 'sport = :18673')" ]]
fi
if ! grep -Fxq 'import folio-test.caddy' Caddyfile; then printf '\nimport folio-test.caddy\n' >> "$backup/main"; fi
rollback(){
  trap - ERR
  cp -p "$backup/original" Caddyfile
  if [[ -f "$backup/site" ]]; then cp -p "$backup/site" folio-test.caddy; else unlink folio-test.caddy; fi
  systemctl reload caddy
  echo "Folio site rolled back" >&2
  exit 1
}
trap rollback ERR
install -o root -g root -m 644 "$root/current/deploy/folio-test.caddy" folio-test.caddy
if [[ ${1:-} == domain ]]; then
  getent ahosts folio-test.patch-x.cn >/dev/null
  sed -i 's|^https://note-test.patch-x.cn:18673 {|https://note-test.patch-x.cn:18673, https://folio-test.patch-x.cn {|' folio-test.caddy
fi
caddy fmt --overwrite folio-test.caddy
candidate=$(mktemp /etc/caddy/.Folio.XXXXXXXX)
cp -p "$backup/main" "$candidate"
caddy validate --config "$candidate" --adapter caddyfile >/dev/null
cmp -s Caddyfile "$backup/original" || { echo "concurrent Caddy change, leaving other sites untouched" >&2; exit 1; }
mv -f "$candidate" Caddyfile
systemctl reload caddy
curl --resolve note-test.patch-x.cn:18673:127.0.0.1 --retry 3 --retry-connrefused --retry-delay 2 --max-time 8 -fsS https://note-test.patch-x.cn:18673/folio/api/v1/health | grep -q '"service":"folio"'
systemctl is-active --quiet patchx-note-api
trap - ERR
printf 'Folio HTTPS listener ready\n'
