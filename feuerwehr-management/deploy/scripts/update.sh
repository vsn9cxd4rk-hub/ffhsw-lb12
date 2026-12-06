#!/bin/bash
# =============================================================================
# Feuerwehr Management System - Update-Skript
# Führt ein Update auf die neueste Version durch (mit vorherigem Backup)
# Ausführen als: sudo bash /var/www/feuerwehr/scripts/update.sh
# =============================================================================
set -e

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC}  $*"; }
success() { echo -e "${GREEN}[OK]${NC}    $*"; }
warning() { echo -e "${YELLOW}[WARN]${NC}  $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

APP_DIR="/var/www/feuerwehrmanagement"
LOG_DIR="/var/log/feuerwehrmanagement"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[[ $EUID -ne 0 ]] && error "Dieses Script muss als root ausgeführt werden: sudo bash update.sh"

# App-Benutzer ermitteln: bevorzugt den in INSTALL-MANJARO.md vorgesehenen
# Service-User "lb12admin". Läuft eine Installation stattdessen unter einem
# anderen Benutzer (z.B. weil dieser Setup-Schritt übersprungen wurde), wird
# stattdessen der tatsächliche Besitzer von APP_DIR verwendet. Vorher war
# APP_USER hart auf "lb12admin" codiert - chown/su schlugen dann mit
# "invalid user" fehl, sobald dieser Systembenutzer nicht existiert, und
# npm/prisma liefen als root weiter, was root-eigene Dateien in APP_DIR
# hinterließ, auf die der eigentliche App-Benutzer keinen Zugriff mehr hatte.
if id "lb12admin" &>/dev/null; then
  APP_USER="lb12admin"
elif [[ -d "$APP_DIR" ]]; then
  APP_USER="$(stat -c '%U' "$APP_DIR")"
else
  APP_USER="${SUDO_USER:-root}"
fi
[[ -z "$APP_USER" || "$APP_USER" == "root" ]] && warning "App-Benutzer konnte nicht sicher ermittelt und läuft als 'root' - besser vorher lb12admin gemäß INSTALL-MANJARO.md anlegen."
info "App-Benutzer: ${APP_USER}"

echo ""
echo "=================================================================="
echo "  Feuerwehr Management System - Update"
echo "=================================================================="
echo ""

# --------------------------------------------------------------------------
# Quell-Verzeichnis bestimmen
# --------------------------------------------------------------------------
# Versuche den Projektordner zu finden (wo update.sh liegt)
# Bei der Ausführung aus /var/www/feuerwehr/scripts/ nehmen wir einen
# zusätzlichen Parameter entgegen oder fragen nach
if [[ -n "${1:-}" && -d "${1}" ]]; then
  SOURCE_DIR="$1"
else
  read -p "Pfad zum neuen Quellcode (Projektverzeichnis): " SOURCE_DIR
  [[ -z "$SOURCE_DIR" ]] && error "Kein Quellverzeichnis angegeben"
  [[ ! -d "$SOURCE_DIR" ]] && error "Verzeichnis '$SOURCE_DIR' nicht gefunden"
fi

info "Quellverzeichnis: $SOURCE_DIR"

# Ab 1.5.0 wird Node.js 22.12 oder neuer benötigt (Vite 8, Prisma 7); Node 20 ist seit
# 30.04.2026 End-of-Life
NODE_VERSION="$(node -v 2>/dev/null | sed -E 's/^v//')"
NODE_MAJOR="${NODE_VERSION%%.*}"
NODE_MINOR="$(echo "$NODE_VERSION" | cut -d. -f2)"
if [[ -z "$NODE_VERSION" || "$NODE_MAJOR" -lt 22 || ( "$NODE_MAJOR" -eq 22 && "$NODE_MINOR" -lt 12 ) ]]; then
  error "Node.js 22.12 oder neuer erforderlich (installiert: $(node -v 2>/dev/null || echo keins)). Manjaro: sudo pacman -S nodejs npm"
fi
info "Node.js: $(node -v)"
echo ""
read -p "Update durchführen? Vorher wird ein Backup erstellt. [j/N]: " CONFIRM
[[ "${CONFIRM,,}" != "j" && "${CONFIRM,,}" != "y" ]] && { info "Abgebrochen."; exit 0; }
echo ""

# --------------------------------------------------------------------------
# Pre-Update-Backup
# --------------------------------------------------------------------------
# backup.sh aus dem neuen Quellcode bevorzugen: Es liest die Zugangsdaten nur aus DATABASE_URL
# und passt damit zu jeder Installation; das installierte kann veraltet sein (bis 1.5.1 mit fest
# eingetragenem Passwort). Schlägt das Backup fehl, wird abgebrochen, bevor sich etwas ändert.
# Bis 1.5.1 lief das Update hier weiter ("backup.sh && success" bricht unter set -e nicht ab).
info "Pre-Update-Backup wird erstellt..."
BACKUP_SCRIPT="${SOURCE_DIR}/deploy/scripts/backup.sh"
[[ -f "$BACKUP_SCRIPT" ]] || BACKUP_SCRIPT="${APP_DIR}/scripts/backup.sh"
if [[ -f "$BACKUP_SCRIPT" ]]; then
  if bash "$BACKUP_SCRIPT"; then
    success "Pre-Update-Backup erstellt"
  else
    error "Pre-Update-Backup fehlgeschlagen - Update abgebrochen, es wurde nichts geändert"
  fi
elif [[ "${SKIP_BACKUP:-}" == "1" ]]; then
  warning "Kein backup.sh gefunden, Backup übersprungen (SKIP_BACKUP=1)"
else
  error "Kein backup.sh gefunden - ohne Backup kein Update (bewusst ohne Backup: SKIP_BACKUP=1)"
fi

# --------------------------------------------------------------------------
# Backend aktualisieren
# --------------------------------------------------------------------------
info "Backend wird aktualisiert..."

# Kopiere neuen Backend-Code
rsync -a --delete \
  --exclude=".env" \
  --exclude="node_modules" \
  --exclude="dist" \
  "${SOURCE_DIR}/webapp/backend/" "${APP_DIR}/backend/"

cd "${APP_DIR}/backend"

# Build braucht die devDependencies (TypeScript, Prisma-CLI); danach werden sie entfernt
info "  npm-Abhängigkeiten werden installiert..."
npm ci

info "  Prisma Client wird generiert..."
npx prisma generate

info "  TypeScript wird kompiliert..."
npm run build

# Schemaänderungen kommen als idempotente SQL-Skripte (deploy/migrate-<von>-to-<nach>.sql).
# prisma db push ist hier ungeeignet: Es würde die über init-db.sql angelegten
# Bestandstabellen umbauen und scheitert an FK-Indizes bzw. events.bswData.
info "  Datenbankmigrationen werden ausgeführt..."
shopt -s nullglob
# Alle Skripte ab 1.3.x in Versionsreihenfolge; jedes ist idempotent und darf erneut laufen.
# Prisma 7: Die Verbindung kommt aus prisma.config.ts (DATABASE_URL aus .env), --schema entfällt.
for migration in "${SOURCE_DIR}"/deploy/migrate-1.3.x-to-*.sql "${SOURCE_DIR}"/deploy/migrate-1.4.*-to-*.sql; do
  info "    $(basename "$migration")"
  npx prisma db execute --file "$migration"
done
shopt -u nullglob

npm prune --omit=dev

success "Backend aktualisiert"

# --------------------------------------------------------------------------
# Frontend aktualisieren
# --------------------------------------------------------------------------
if [[ -d "${SOURCE_DIR}/webapp/frontend" ]]; then
  info "Frontend wird aktualisiert..."

  FRONTEND_SRC="${SOURCE_DIR}/webapp/frontend"
  cd "${FRONTEND_SRC}"

  info "  npm-Abhängigkeiten werden installiert..."
  npm ci 2>/dev/null || npm install

  info "  Frontend wird gebaut..."
  npm run build

  info "  Frontend wird deployed..."
  rm -rf "${APP_DIR}/frontend"/*
  cp -r dist/. "${APP_DIR}/frontend/"

  success "Frontend aktualisiert"
else
  warning "Frontend-Quellcode nicht gefunden, Frontend wird nicht aktualisiert"
fi

# --------------------------------------------------------------------------
# Hilfsskripte aktualisieren
# --------------------------------------------------------------------------
if [[ -d "${SOURCE_DIR}/deploy" ]]; then
  info "Hilfsskripte werden aktualisiert..."
  for script in backup.sh update.sh restore.sh check-health.sh; do
    if [[ -f "${SOURCE_DIR}/deploy/scripts/${script}" ]]; then
      cp "${SOURCE_DIR}/deploy/scripts/${script}" "${APP_DIR}/scripts/${script}"
      chmod +x "${APP_DIR}/scripts/${script}"
    fi
  done
  chown "${APP_USER}:${APP_USER}" "${APP_DIR}/scripts/"*.sh 2>/dev/null || true
  success "Hilfsskripte aktualisiert"

  # Nächtlicher Restore (nur Backup-System): nur ersetzen, wo er schon installiert ist. Ab 1.5.2
  # liest er das Passwort aus DATABASE_URL; die alte Fassung wird daneben aufbewahrt.
  if [[ -f "${SOURCE_DIR}/deploy/scripts/restore-auto.sh" ]]; then
    for target in "${APP_DIR}/scripts/restore-auto.sh" /usr/local/sbin/feuerwehr-restore-auto.sh; do
      [[ -f "$target" ]] || continue
      cmp -s "${SOURCE_DIR}/deploy/scripts/restore-auto.sh" "$target" && continue
      cp -p "$target" "${target}.bak-$(date +%Y%m%d-%H%M%S)"
      chmod 600 "${target}".bak-*
      cp "${SOURCE_DIR}/deploy/scripts/restore-auto.sh" "$target"
      success "Nächtlicher Restore aktualisiert: ${target} (alte Fassung: ${target}.bak-*)"
    done
  fi
fi

# --------------------------------------------------------------------------
# Berechtigungen setzen
# --------------------------------------------------------------------------
chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/backend"
chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/frontend"
chmod 600 "${APP_DIR}/backend/.env"

# --------------------------------------------------------------------------
# Backend neustarten
# --------------------------------------------------------------------------
info "Backend wird neugestartet..."
if su -c "pm2 reload feuerwehr-backend --update-env" "${APP_USER}" 2>/dev/null; then
  success "Backend neu gestartet (reload)"
elif pm2 reload feuerwehr-backend --update-env 2>/dev/null; then
  success "Backend neu gestartet (reload, root)"
else
  warning "PM2 reload fehlgeschlagen, versuche restart..."
  pm2 restart feuerwehr-backend 2>/dev/null || \
    su -c "cd ${APP_DIR} && pm2 start ecosystem.config.js" "${APP_USER}"
  success "Backend neugestartet"
fi

# Nginx neu laden (für den Fall, dass sich die Config geändert hat)
if [[ -f "${SOURCE_DIR}/deploy/nginx/feuerwehr.conf" ]]; then
  info "Nginx-Konfiguration wird geprüft..."
  nginx -t 2>/dev/null && systemctl reload nginx && success "Nginx neu geladen"
fi

pm2 save >/dev/null 2>&1 || true

# --------------------------------------------------------------------------
# Abschluss
# --------------------------------------------------------------------------
echo ""
echo "=================================================================="
echo -e "${GREEN}  Update erfolgreich abgeschlossen!${NC}"
echo "=================================================================="
echo ""
info "Backend-Status:"
pm2 status feuerwehr-backend 2>/dev/null || true
echo ""
info "Bei Problemen: pm2 logs feuerwehr-backend"
info "Rollback:      ${APP_DIR}/scripts/restore.sh"
echo ""
