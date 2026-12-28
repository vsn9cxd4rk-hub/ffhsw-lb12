#!/bin/bash
# =============================================================================
# Prüft alle LB12-Rechner (-1 produktiv, -2/-3 Backup) und die Backups.
# Nur lesend. Auf pcffwhswlb12-1 als lb12admin ausführen:
#   bash check-systems.sh            alle Rechner
#   bash check-systems.sh 3          nur -3 (Vergleich mit -1 bleibt aktiv)
# Zeilen: OK / INFO / WARN / FEHLER, letzte Zeile RESULT: …
# Exit: 0 = ok, 1 = Warnungen, 2 = Fehler
# =============================================================================
set -u

# Läuft auf dem jeweiligen Rechner; $1 = Nummer (1, 2, 3)
probe() {
  local nr=$1 app=/var/www/feuerwehrmanagement log=/var/log/feuerwehrmanagement
  local s f n age out code latest today max kern
  ok()   { echo "OK     $*"; }
  info() { echo "INFO   $*"; }
  warn() { echo "WARN   $*"; }
  err()  { echo "FEHLER $*"; }
  today=$(date +%F)

  # --- System ---
  info "$(uname -r), $(uptime -p)"
  out=$(systemctl --failed --no-legend --plain | awk '{print $1}' | xargs)
  [[ -z $out ]] && ok "keine fehlgeschlagenen Dienste" || err "fehlgeschlagene Dienste: $out"
  local services="nginx mariadb cronie pm2-lb12admin avahi-daemon smartd"
  [[ $nr != 1 ]] && services+=" sshd"
  out=""
  for s in $services; do systemctl is-active --quiet "$s" || out+=" $s"; done
  [[ -z $out ]] && ok "Dienste aktiv: $services" || err "Dienste nicht aktiv:$out"

  max=$(df --output=pcent -x tmpfs -x devtmpfs -x efivarfs | tail -n +2 | tr -dc '0-9\n' | sort -n | tail -1)
  if ((max >= 90)); then err "Dateisystem zu ${max}% voll"
  elif ((max >= 80)); then warn "Dateisystem zu ${max}% voll"
  else ok "Speicherplatz: höchstens ${max}% belegt"; fi

  kern=/usr/lib/modules/$(uname -r)
  [[ -d $kern ]] && ok "laufender Kernel ist installiert" || warn "Neustart nötig (Kernel wurde aktualisiert)"
  [[ $(timedatectl show -p NTPSynchronized --value) == yes ]] && ok "Uhrzeit synchron" || warn "Uhrzeit nicht synchron"

  # --- Anwendung ---
  code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1:3001/api/health)
  [[ $code == 200 ]] && ok "Backend antwortet (v$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' $app/backend/package.json | head -1))" || err "Backend HTTP $code"
  code=$(curl -sk -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1/)
  [[ $code =~ ^(200|30.)$ ]] && ok "nginx antwortet" || err "nginx HTTP $code"
  n=$(grep -cE "^($today|$(date -d yesterday +%F))" $log/health.log 2>/dev/null)
  [[ ${n:-0} == 0 ]] && ok "health.log ohne Meldungen seit gestern" || warn "health.log: $n Meldungen seit gestern"

  # --- Platten ---
  if sudo -n true 2>/dev/null; then
    out=$(sudo -n btrfs device stats / 2>&1 | awk '$NF != 0')
    [[ -z $out ]] && ok "btrfs ohne Fehlerzähler" || err "btrfs: $out"
    if command -v smartctl >/dev/null; then
      for f in $(lsblk -dnbo NAME,TYPE,SIZE | awk '$2=="disk" && $3>0 && $1!~/^zram/ {print $1}'); do
        out=$(sudo -n smartctl -HA -l selftest "/dev/$f" 2>&1)
        if ! grep -qE 'PASSED|: OK' <<<"$out"; then err "SMART /dev/$f nicht PASSED"
        elif grep -qE '^# 1 .*(failure|Fatal)' <<<"$out"; then err "SMART /dev/$f: letzter Selbsttest fehlgeschlagen (smartctl -a /dev/$f)"
        elif awk '($1==5||$1==187||$1==197||$1==198) && $10+0>0 {b=1} END{exit !b}' <<<"$out"; then warn "SMART /dev/$f: defekte Sektoren gezählt"
        else ok "SMART /dev/$f PASSED, keine defekten Sektoren"; fi
      done
    else info "smartmontools fehlt – Plattenzustand nicht prüfbar"; fi
    n=$(sudo -n journalctl -p err --since -24h -q --no-pager | grep -vcE 'gkr-pam|nouveau|BAMF Application')
    [[ $n == 0 ]] && ok "Journal ohne Fehler (24 h)" || warn "Journal: $n Fehlerzeilen in 24 h (journalctl -p err --since -24h)"
  else warn "sudo ohne Passwort geht nicht – Platten und Journal nicht geprüft"; fi

  # --- Updates ---
  if [[ -r /var/log/os-update.log ]]; then
    s=$(grep -E '=== OS-Update beendet' /var/log/os-update.log | tail -1 | cut -c1-10)
    age=$(( ($(date +%s) - $(date -d "${s:-1970-01-01}" +%s)) / 86400 ))
    ((age <= 8)) && ok "OS-Update zuletzt beendet: $s" || warn "OS-Update zuletzt beendet: ${s:-nie}"
  else warn "/var/log/os-update.log fehlt"; fi

  # --- Backups ---
  latest=$(ls -t $app/backups/daily/feuerwehr_*.tar.gz 2>/dev/null | head -1)
  if [[ -z $latest ]]; then err "kein Tages-Backup vorhanden"; return; fi
  s=$(basename "$latest" | sed -E 's/.*_([0-9]{8})_([0-9]{2})([0-9]{2})([0-9]{2}).*/\1 \2:\3:\4/')
  age=$(( ($(date +%s) - $(date -d "$s" +%s)) / 3600 ))
  # Transfer läuft erst um 3 Uhr, daher etwas Luft über 24 h
  ((age <= 26)) && ok "neuestes Backup: $(basename "$latest") (${age} h alt)" || err "neuestes Backup ist ${age} h alt: $(basename "$latest")"
  n=0; out=""
  for f in $app/backups/daily/*.tar.gz $app/backups/monthly/*.tar.gz; do
    [[ -f $f ]] || continue
    n=$((n+1)); gzip -t "$f" 2>/dev/null || out+=" $(basename "$f")"
  done
  [[ -z $out ]] && ok "alle $n lokalen Backup-Archive lesbar" || err "defekte Archive:$out"
  if tar xzOf "$latest" database.sql.gz 2>/dev/null | gzip -dc 2>/dev/null | tail -1 | grep -q '^-- Dump completed' \
     && tar xzOf "$latest" uploads.tar.gz 2>/dev/null | tar tz >/dev/null 2>&1; then
    ok "neuestes Backup: Datenbank-Dump vollständig, Uploads lesbar"
  else err "neuestes Backup: Dump unvollständig oder Uploads nicht lesbar"; fi
  # Lücken in den letzten 7 Tagen
  out=""
  for i in 1 2 3 4 5 6; do
    s=$(date -d "-$i day" +%Y%m%d)
    ls $app/backups/daily/feuerwehr_*_"${s}"_*.tar.gz >/dev/null 2>&1 || out+=" $s"
  done
  [[ -z $out ]] && ok "Backups der letzten 6 Tage lückenlos" || warn "Tages-Backup fehlt:$out"

  if [[ $nr == 1 ]]; then
    n=$(find $app/uploads -type f -newer "$latest" | wc -l)
    ((n)) && info "$n Upload(s) seit dem letzten Backup (kommen mit dem nächsten)"
    [[ -f $app/backups/monthly/feuerwehr_lb12_$(date +%Y-%m).tar.gz ]] && ok "Monats-Backup vorhanden" || warn "Monats-Backup $(date +%Y-%m) fehlt"
  else
    # Nächtlicher Restore (04:30) beweist, dass das Backup wirklich einspielbar ist
    s=$( ((10#$(date +%H) >= 5)) && echo "$today" || date -d yesterday +%F )
    out=$(grep -a "^$s" $log/restore-auto.log 2>/dev/null)
    if grep -q 'Automatischer Restore erfolgreich' <<<"$out"; then ok "Restore-Test vom $s erfolgreich ($(sed -n 's/.*Backup : //p' <<<"$out" | tail -1))"
    else err "kein erfolgreicher Restore vom $s in restore-auto.log"; fi
  fi
  if [[ $nr == 3 ]]; then
    if mountpoint -q /mnt/archiv; then
      cmp -s "$latest" "/mnt/archiv/feuerwehr/taeglich/$(basename "$latest")" \
        && ok "neuestes Backup identisch im Langzeitarchiv ($(ls /mnt/archiv/feuerwehr/taeglich/*.tar.gz | wc -l) Tages-Backups)" \
        || warn "neuestes Backup nicht (identisch) im Langzeitarchiv (Lauf täglich 6 Uhr)"
    else err "/mnt/archiv ist nicht eingehängt"; fi
  fi
  echo "HASH $(basename "$latest") $(sha256sum < "$latest" | cut -d' ' -f1)"
}

[[ $(hostname) == pcffwhswlb12-1 ]] || { echo "RESULT: ABGEBROCHEN – bitte auf pcffwhswlb12-1 ausführen"; exit 2; }
targets=("$@"); ((${#targets[@]})) || targets=(1 2 3)
for t in "${targets[@]}"; do [[ $t =~ ^[123]$ ]] || { echo "Aufruf: $0 [1] [2] [3]"; exit 2; }; done

errors=0; warnings=0; ref=""
count() { errors=$((errors + $(grep -c '^FEHLER' <<<"$1"))); warnings=$((warnings + $(grep -c '^WARN' <<<"$1"))); }
ref_latest=$(ls -t /var/www/feuerwehrmanagement/backups/daily/feuerwehr_*.tar.gz 2>/dev/null | head -1)
[[ -n $ref_latest ]] && ref="HASH $(basename "$ref_latest") $(sha256sum < "$ref_latest" | cut -d' ' -f1)"

for t in "${targets[@]}"; do
  echo "=== pcffwhswlb12-$t"
  if [[ $t == 1 ]]; then out=$(LC_ALL=C.UTF-8 probe 1 2>&1)
  else
    out=$( { declare -f probe; echo "export LC_ALL=C.UTF-8; probe $t"; } \
      | ssh -o BatchMode=yes -o ConnectTimeout=10 "lb12admin@pcffwhswlb12-$t.local" 'bash -s' 2>&1 ) \
      || out+=$'\n'"FEHLER Abfrage per SSH fehlgeschlagen"
    hash=$(grep '^HASH' <<<"$out")
    if [[ -n $hash ]]; then
      [[ $hash == "$ref" ]] && out+=$'\n'"OK     neuestes Backup prüfsummengleich mit -1" \
        || out+=$'\n'"FEHLER neuestes Backup weicht von -1 ab"
    fi
  fi
  grep -v '^HASH' <<<"$out"; count "$out"
done

echo "RESULT: ${errors} Fehler, ${warnings} Warnungen"
((errors)) && exit 2
((warnings)) && exit 1
exit 0
