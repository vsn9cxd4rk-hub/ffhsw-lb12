#!/bin/bash
# =============================================================================
# Feuerwehr Management System - Release-Paket auf eine bestehende Installation
# (Manjaro/Linux, /var/www/feuerwehrmanagement) einspielen.
#
#   sudo bash apply-release.sh <paket.tar.gz> --check   # nur prüfen, nichts ändern
#   sudo bash apply-release.sh <paket.tar.gz> --yes     # Update durchführen
#
# Weitere Optionen:
#   --allow-same        gleiche Version erneut einspielen (z.B. nach Abbruch)
#   --allow-downgrade   ältere Version einspielen (Rollback des Programmstands)
#
# Ablauf: Paket prüfen und nach /opt/feuerwehr-releases entpacken, Vorbedingungen prüfen
# (Node.js laut engines, pm2, .env, LibreOffice, Plattenplatz), update.sh AUS DEM PAKET
# installieren (ältere Skripte passen nicht zu neuen Prisma-Versionen), update.sh ausführen
# (macht selbst das Pre-Update-Backup), danach Version, pm2, Health und Datenmigrationen prüfen.
# Jede Zeile "RESULT: ..." am Ende ist maschinenlesbar.
# =============================================================================
set -uo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC}  $*"; }
ok()      { echo -e "${GREEN}[OK]${NC}    $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC}  $*"; WARNINGS=$((WARNINGS + 1)); }
fail()    { echo -e "${RED}[FEHLER]${NC} $*"; ERRORS=$((ERRORS + 1)); }
die()     { echo -e "${RED}[FEHLER]${NC} $*"; echo "RESULT: ABORTED"; exit 1; }

APP_DIR="${FWM_APP_DIR:-/var/www/feuerwehrmanagement}"   # FWM_APP_DIR nur für Tests
LOG_DIR="/var/log/feuerwehrmanagement"
RELEASE_ROOT="${FWM_RELEASE_ROOT:-/opt/feuerwehr-releases}"
HEALTH_URL="http://127.0.0.1:3001/api/health"
WARNINGS=0; ERRORS=0

PKG=""; MODE=""; ALLOW_SAME=false; ALLOW_DOWNGRADE=false
for arg in "$@"; do
  case "$arg" in
    --check) MODE="check" ;;
    --yes) MODE="run" ;;
    --allow-same) ALLOW_SAME=true ;;
    --allow-downgrade) ALLOW_DOWNGRADE=true ;;
    -*) die "Unbekannte Option: $arg" ;;
    *) PKG="$arg" ;;
  esac
done
[[ -z "$PKG" || -z "$MODE" ]] && die "Aufruf: sudo bash apply-release.sh <paket.tar.gz> --check|--yes [--allow-same] [--allow-downgrade]"
[[ $EUID -ne 0 ]] && die "Muss als root laufen (sudo)"
[[ -f "$PKG" ]] || die "Paket nicht gefunden: $PKG"
PKG="$(readlink -f "$PKG")"

# --------------------------------------------------------------------------
# 1. Paket prüfen (Aufbau, keine Pfade außerhalb des Paketordners)
# --------------------------------------------------------------------------
info "Paket: $PKG"
ENTRIES="$(tar -tzf "$PKG" 2>/dev/null)" || die "Paket ist kein lesbares tar.gz"
TOP="$(echo "$ENTRIES" | head -1 | cut -d/ -f1)"
[[ "$TOP" =~ ^feuerwehr-management-system_v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Unerwarteter Paketordner: '$TOP'"
# Here-Strings statt "echo | grep -q": grep -q beendet beim ersten Treffer, echo stirbt dann an
# SIGPIPE (141) und mit pipefail gilt die Pipeline als fehlgeschlagen. Das lehnte gültige
# Pakete ab und machte die Prüfung auf fremde Pfade wirkungslos.
if grep -qvE "^${TOP}(/|$)" <<<"$ENTRIES" || grep -qE '(^|/)\.\.(/|$)' <<<"$ENTRIES"; then
  die "Paket enthält Pfade außerhalb von ${TOP}/ - wird nicht entpackt"
fi
for f in webapp/backend/package.json webapp/frontend/package.json deploy/scripts/update.sh; do
  grep -qxF "${TOP}/${f}" <<<"$ENTRIES" || die "Paket unvollständig, es fehlt ${f}"
done
NEW_VERSION="$(tar -xOzf "$PKG" "${TOP}/webapp/backend/package.json" | grep -m1 '"version"' | sed -E 's/.*"version": *"([^"]+)".*/\1/')"
[[ "$TOP" == "feuerwehr-management-system_v${NEW_VERSION}" ]] || die "Ordnername ${TOP} passt nicht zur Version ${NEW_VERSION}"
ok "Paket ${NEW_VERSION} ist vollständig"

# --------------------------------------------------------------------------
# 2. Bestehende Installation
# --------------------------------------------------------------------------
[[ -f "${APP_DIR}/backend/package.json" ]] || die "Keine Installation unter ${APP_DIR} gefunden"
OLD_VERSION="$(grep -m1 '"version"' "${APP_DIR}/backend/package.json" | sed -E 's/.*"version": *"([^"]+)".*/\1/')"
info "Installiert: ${OLD_VERSION}  ->  Paket: ${NEW_VERSION}"
if [[ "$OLD_VERSION" == "$NEW_VERSION" ]]; then
  $ALLOW_SAME || die "Version ${NEW_VERSION} ist bereits installiert (erneut einspielen: --allow-same)"
  warn "Gleiche Version wird erneut eingespielt"
elif [[ "$(printf '%s\n%s\n' "$OLD_VERSION" "$NEW_VERSION" | sort -V | head -1)" == "$NEW_VERSION" ]]; then
  $ALLOW_DOWNGRADE || die "Paket ${NEW_VERSION} ist älter als ${OLD_VERSION} (Rollback nur mit --allow-downgrade, Datenbank vorher per restore.sh zurückspielen)"
  warn "Downgrade ${OLD_VERSION} -> ${NEW_VERSION}"
fi
OLD_MINOR="${OLD_VERSION%.*}"; NEW_MINOR="${NEW_VERSION%.*}"
[[ "$OLD_MINOR" != "$NEW_MINOR" ]] && info "Minor-Sprung ${OLD_MINOR} -> ${NEW_MINOR}: versionsspezifische Schritte in deploy/UPDATE-MANJARO.md des Pakets beachten"

if id lb12admin &>/dev/null; then APP_USER="lb12admin"; else APP_USER="$(stat -c '%U' "$APP_DIR")"; fi
info "App-Benutzer: ${APP_USER}"

# --------------------------------------------------------------------------
# 3. Vorbedingungen
# --------------------------------------------------------------------------
# Node.js: Mindestversion aus "engines" des neuen Backends (z.B. ">=22.12.0")
NODE_REQ="$(tar -xOzf "$PKG" "${TOP}/webapp/backend/package.json" | tr -d '\n' | sed -nE 's/.*"engines": *\{[^}]*"node": *">=([0-9.]+)".*/\1/p')"
NODE_REQ="${NODE_REQ:-22}"
NODE_HAVE="$(node -v 2>/dev/null | sed 's/^v//')"
if [[ -z "$NODE_HAVE" ]]; then
  fail "Node.js nicht installiert (benötigt >= ${NODE_REQ}): sudo pacman -S nodejs npm"
elif [[ "$(printf '%s\n%s\n' "$NODE_REQ" "$NODE_HAVE" | sort -V | head -1)" != "$NODE_REQ" ]]; then
  fail "Node.js ${NODE_HAVE} zu alt, benötigt >= ${NODE_REQ}: sudo pacman -Syu nodejs npm"
else
  ok "Node.js ${NODE_HAVE} (benötigt >= ${NODE_REQ})"
fi

PM2_STATUS="$(su -c "pm2 jlist 2>/dev/null" "$APP_USER" 2>/dev/null | python3 -c "import sys,json
try:
  p=[x for x in json.load(sys.stdin) if x.get('name')=='feuerwehr-backend']; print(p[0]['pm2_env']['status'] if p else 'not_found')
except Exception: print('unknown')" 2>/dev/null)"
[[ "$PM2_STATUS" == "online" ]] && ok "pm2: feuerwehr-backend online" || warn "pm2: feuerwehr-backend ist '${PM2_STATUS:-unknown}' (update.sh versucht einen Start)"

ENV_FILE="${APP_DIR}/backend/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  fail ".env fehlt: ${ENV_FILE}"
else
  SECRET="$(grep -m1 '^JWT_ACCESS_SECRET=' "$ENV_FILE" | cut -d= -f2- | tr -d '"'"'"'\r')"
  if [[ ${#SECRET} -lt 32 || "$SECRET" == *change-me* || "$SECRET" == *change-in-production* ]]; then
    fail ".env: JWT_ACCESS_SECRET fehlt, ist kürzer als 32 Zeichen oder ein Platzhalter (Backend startet ab 1.4.0 nicht): openssl rand -base64 48"
  else
    ok ".env: JWT_ACCESS_SECRET gesetzt (${#SECRET} Zeichen)"
  fi
  grep -q '^NODE_ENV=production' "$ENV_FILE" && ok ".env: NODE_ENV=production" || warn ".env: NODE_ENV=production fehlt (Login-Sperren aus)"
  grep -q '^DATABASE_URL=' "$ENV_FILE" && ok ".env: DATABASE_URL gesetzt" || fail ".env: DATABASE_URL fehlt"
fi

if command -v soffice &>/dev/null || command -v libreoffice &>/dev/null; then
  ok "LibreOffice vorhanden (PDF-Erzeugung)"
else
  warn "LibreOffice fehlt - PDF-Berichte und Lagekarte als PDF gehen nicht: sudo pacman -S libreoffice-fresh"
fi

[[ -x "${APP_DIR}/scripts/backup.sh" || -f "${APP_DIR}/scripts/backup.sh" ]] && ok "backup.sh vorhanden (update.sh legt damit das Pre-Update-Backup an)" \
  || fail "${APP_DIR}/scripts/backup.sh fehlt - ohne Backup kein Update"

FREE_MB="$(df -Pm "$APP_DIR" | awk 'NR==2 {print $4}')"
[[ "${FREE_MB:-0}" -ge 2048 ]] && ok "Freier Platz: ${FREE_MB} MB" || fail "Nur ${FREE_MB} MB frei unter ${APP_DIR} (benötigt ca. 2 GB für npm ci, Builds und Backup)"

for t in curl rsync python3; do command -v "$t" &>/dev/null || fail "Programm fehlt: $t"; done

echo ""
if [[ $ERRORS -gt 0 ]]; then
  echo "RESULT: PRECHECK_FAILED errors=${ERRORS} warnings=${WARNINGS} installed=${OLD_VERSION} package=${NEW_VERSION}"
  exit 2
fi
if [[ "$MODE" == "check" ]]; then
  echo "RESULT: PRECHECK_OK warnings=${WARNINGS} installed=${OLD_VERSION} package=${NEW_VERSION}"
  exit 0
fi

# --------------------------------------------------------------------------
# 4. Entpacken und update.sh aus dem Paket installieren
# --------------------------------------------------------------------------
mkdir -p "$RELEASE_ROOT" "$LOG_DIR"
SRC="${RELEASE_ROOT}/${TOP}"
rm -rf "$SRC"
tar -xzf "$PKG" -C "$RELEASE_ROOT" --no-same-owner || die "Entpacken fehlgeschlagen"
ok "Entpackt nach ${SRC}"
chmod -R a+rX "$SRC"   # update.sh kopiert daraus auch Dateien, die der App-Benutzer lesen muss

LOG_FILE="${LOG_DIR}/release-update-$(date +%Y%m%d-%H%M%S)-v${NEW_VERSION}.log"
info "Protokoll: ${LOG_FILE}"

# Die installierten Skripte können zu alt sein: das 1.4.x-update.sh bricht mit Prisma 7 ab, das
# 1.4.x-backup.sh nimmt ein fest eingetragenes DB-Passwort statt dem aus DATABASE_URL (Dump
# scheitert, wo es abweicht). update.sh kopiert sie erst am Ende, also hier vorher installieren.
for script in update.sh backup.sh restore.sh; do
  [[ -f "${SRC}/deploy/scripts/${script}" ]] || continue
  [[ -f "${APP_DIR}/scripts/${script}" ]] && cp -p "${APP_DIR}/scripts/${script}" "${APP_DIR}/scripts/${script}.vor-v${NEW_VERSION}"
  cp "${SRC}/deploy/scripts/${script}" "${APP_DIR}/scripts/${script}"
  chmod +x "${APP_DIR}/scripts/${script}"
  chown "${APP_USER}:${APP_USER}" "${APP_DIR}/scripts/${script}" 2>/dev/null || true
done
ok "update.sh, backup.sh, restore.sh aus dem Paket installiert (alte Fassungen: scripts/*.vor-v${NEW_VERSION})"

LAST_BACKUP_BEFORE="$(ls -1t "${APP_DIR}"/backups/daily/*.tar.gz 2>/dev/null | head -1)"
START_TS="$(date '+%Y-%m-%d %H:%M')"

# Eigenes Backup vorweg: update.sh ruft "backup.sh && success" auf, ein fehlgeschlagenes
# Backup bricht dort trotz set -e NICHT ab. Hier wird bei Fehler abgebrochen, bevor sich etwas ändert.
info "Backup vor dem Update (backup.sh)..."
if ! bash "${APP_DIR}/scripts/backup.sh" >"${LOG_FILE%.log}-backup.log" 2>&1; then
  tail -15 "${LOG_FILE%.log}-backup.log"
  die "backup.sh fehlgeschlagen (${LOG_FILE%.log}-backup.log) - Update nicht gestartet; installiert wurden nur update.sh/backup.sh/restore.sh aus dem Paket. Die Fehlermeldung von mysqldump unterdrückt backup.sh (2>/dev/null): Dump von Hand mit MYSQL_PWD und den Werten aus DATABASE_URL testen, Passwort nicht ausgeben"
fi
OWN_BACKUP="$(ls -1t "${APP_DIR}"/backups/daily/*.tar.gz 2>/dev/null | head -1)"
[[ -n "$OWN_BACKUP" && "$OWN_BACKUP" != "$LAST_BACKUP_BEFORE" ]] || die "backup.sh lief, aber unter ${APP_DIR}/backups/daily liegt keine neue Datei - Update nicht gestartet"
ok "Backup: ${OWN_BACKUP}"
LAST_BACKUP_BEFORE="$OWN_BACKUP"

# --------------------------------------------------------------------------
# 5. update.sh ausführen (Bestätigungsfrage mit "j" beantworten)
# --------------------------------------------------------------------------
info "update.sh läuft (Backup, npm ci, Builds, Migrationen, Neustart) - dauert ca. 10-20 Minuten..."
printf 'j\n' | bash "${APP_DIR}/scripts/update.sh" "$SRC" 2>&1 | tee "$LOG_FILE"
UPDATE_RC=${PIPESTATUS[1]}

BACKUP_FILE="$(ls -1t "${APP_DIR}"/backups/daily/*.tar.gz 2>/dev/null | head -1)"
[[ -n "$BACKUP_FILE" && "$BACKUP_FILE" != "$LAST_BACKUP_BEFORE" ]] && ok "Pre-Update-Backup: ${BACKUP_FILE}" \
  || warn "Kein neues Backup unter ${APP_DIR}/backups/daily gefunden"

if [[ $UPDATE_RC -ne 0 ]]; then
  fail "update.sh mit Code ${UPDATE_RC} abgebrochen - letzte Zeilen:"
  tail -25 "$LOG_FILE"
  echo "RESULT: UPDATE_FAILED rc=${UPDATE_RC} installed_before=${OLD_VERSION} package=${NEW_VERSION} backup=${BACKUP_FILE:-none} log=${LOG_FILE}"
  exit 3
fi

# --------------------------------------------------------------------------
# 6. Nachprüfung
# --------------------------------------------------------------------------
INSTALLED_NOW="$(grep -m1 '"version"' "${APP_DIR}/backend/package.json" | sed -E 's/.*"version": *"([^"]+)".*/\1/')"
[[ "$INSTALLED_NOW" == "$NEW_VERSION" ]] && ok "Installierte Version: ${INSTALLED_NOW}" || fail "Installierte Version ist ${INSTALLED_NOW}, erwartet ${NEW_VERSION}"

HTTP=000
for _ in $(seq 1 30); do
  HTTP="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$HEALTH_URL" 2>/dev/null || echo 000)"
  [[ "$HTTP" == "200" ]] && break
  sleep 2
done
[[ "$HTTP" == "200" ]] && ok "Health-Check ${HEALTH_URL}: 200" || fail "Health-Check ${HEALTH_URL}: ${HTTP} (pm2 logs feuerwehr-backend)"

PM2_AFTER="$(su -c "pm2 jlist 2>/dev/null" "$APP_USER" 2>/dev/null | python3 -c "import sys,json
try:
  p=[x for x in json.load(sys.stdin) if x.get('name')=='feuerwehr-backend']; print(p[0]['pm2_env']['status'] if p else 'not_found')
except Exception: print('unknown')" 2>/dev/null)"
[[ "$PM2_AFTER" == "online" ]] && ok "pm2: online" || fail "pm2: ${PM2_AFTER}"

if [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1/ 2>/dev/null)" == "200" ]]; then
  ok "nginx liefert die Oberfläche aus"
else
  warn "http://127.0.0.1/ antwortet nicht mit 200 (nginx prüfen)"
fi

echo ""
info "Letzte Datenmigrationen im Backend-Log (neue tragen die Uhrzeit nach ${START_TS}):"
su -c "pm2 logs feuerwehr-backend --lines 400 --nostream 2>/dev/null" "$APP_USER" 2>/dev/null | grep "Datenmigration" | tail -10 || true
ERRLINES="$(su -c "pm2 logs feuerwehr-backend --err --lines 50 --nostream 2>/dev/null" "$APP_USER" 2>/dev/null | grep -ciE 'error|fehler' || true)"
[[ "${ERRLINES:-0}" -gt 0 ]] && warn "${ERRLINES} Fehlerzeilen in den letzten 50 Zeilen des Fehlerlogs (können vom alten Prozess stammen): pm2 logs feuerwehr-backend --err"

# Alte entpackte Pakete aufräumen, die letzten drei bleiben (für Rollback mit deren update.sh)
ls -1dt "${RELEASE_ROOT}"/feuerwehr-management-system_v* 2>/dev/null | tail -n +4 | xargs -r rm -rf

echo ""
if [[ $ERRORS -gt 0 ]]; then
  echo "RESULT: VERIFY_FAILED errors=${ERRORS} warnings=${WARNINGS} installed=${INSTALLED_NOW} backup=${BACKUP_FILE:-none} log=${LOG_FILE}"
  exit 4
fi
echo "RESULT: UPDATED ${OLD_VERSION} -> ${INSTALLED_NOW} warnings=${WARNINGS} backup=${BACKUP_FILE:-none} source=${SRC} log=${LOG_FILE}"
