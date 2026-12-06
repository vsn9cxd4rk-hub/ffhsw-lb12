---
name: "manjaro-release-update"
description: "Bestehende Installation des Feuerwehr Management Systems unter Manjaro/Linux (/var/www/feuerwehrmanagement) automatisiert mit einem Release-Paket (feuerwehr-management-system_vX.Y.Z.tar.gz) aktualisieren: Vorprüfung, update.sh aus dem Paket, Migrationen, Nachprüfung, Rollback-Hinweise. Direkt auf dem Server (Claude Code dort, ohne Repo) oder vom Entwicklungsrechner per SSH."
---

# Release-Paket auf Manjaro einspielen

Aktualisiert eine **bestehende** Installation (`/var/www/feuerwehrmanagement`, pm2-Prozess
`feuerwehr-backend`, nginx) mit einem Paket aus `./create-release.sh`. Für Neuinstallationen
gilt `deploy/INSTALL-MANJARO.md`, nicht dieser Skill.

Die eigentliche Arbeit macht `apply-release.sh` (liegt neben dieser Datei). Es
- prüft das Paket (Aufbau, Version, keine Pfade außerhalb des Paketordners),
- prüft die Vorbedingungen: Node.js laut `engines` des neuen Backends, pm2, `.env`
  (JWT-Secret ≥ 32 Zeichen, `NODE_ENV`, `DATABASE_URL`), LibreOffice, `backup.sh`, 2 GB frei,
- verweigert gleiche oder ältere Versionen ohne `--allow-same` / `--allow-downgrade`,
- entpackt nach `/opt/feuerwehr-releases/<paket>` (die letzten drei bleiben für Rollbacks),
- installiert **`update.sh`, `backup.sh` und `restore.sh` aus dem Paket** (alte Fassungen bleiben
  als `scripts/*.vor-v<version>`). Ältere Skripte passen nicht: Das 1.4.x-`update.sh` bricht mit
  Prisma 7 ab, das 1.4.x-`backup.sh` nutzt ein fest eingetragenes DB-Passwort,
- legt **selbst ein Backup** an und bricht ab, wenn das fehlschlägt. `update.sh` ruft
  `backup.sh && …` auf und liefe trotz `set -e` ohne Backup weiter,
- führt `update.sh` aus: Pre-Update-Backup, `npm ci`, Builds, SQL-Migrationen, pm2-Reload,
- prüft danach installierte Version, Health-Check, pm2, nginx und listet die Datenmigrationen.

Die letzte Ausgabezeile beginnt immer mit `RESULT:`:

| RESULT | Bedeutung |
| --- | --- |
| `PRECHECK_OK` | `--check` ohne Fehler; Warnungen trotzdem lesen |
| `PRECHECK_FAILED` | Vorbedingung fehlt, nichts geändert (Exit 2) |
| `ABORTED` | Paket ungültig, Version passt nicht oder kein root; nichts geändert (Exit 1) |
| `UPDATED a -> b` | erfolgreich, enthält Backup-Datei, Quellordner und Protokoll |
| `UPDATE_FAILED` | `update.sh` abgebrochen (Exit 3), System teilweise aktualisiert |
| `VERIFY_FAILED` | Update gelaufen, Nachprüfung schlägt fehl (Exit 4) |

## Wo der Skill liegt, wo er läuft

- **Skill-Ordner** (`<skill-ordner>` unten): der Ordner dieser `SKILL.md`. Claude Code nennt ihn
  beim Laden des Skills als „Base directory“. Der Skill kommt entweder aus dem Repo
  (`feuerwehr-management/.claude/skills/manjaro-release-update`) oder aus dem Claude-Konto
  (claude.ai → Einstellungen → Skills; dann auf jedem Rechner mit diesem Konto verfügbar, auch
  ohne Repo). Liegt `apply-release.sh` nicht im Skill-Ordner, den Nutzer bitten, den Skill
  vollständig (mit Skript) neu hochzuladen; das Skript nicht nachbauen.
- **Betriebsart** feststellen:
  - **Auf dem Server:** `uname -s` ist `Linux` und `/var/www/feuerwehrmanagement` existiert.
    Claude Code läuft dort unter dem normalen Benutzer (z.B. `lb12admin`), nicht als root.
  - **Per SSH** vom Entwicklungsrechner: sonst. Den SSH-Host erfragen, z.B.
    `lb12admin@feuerwehr-server`.
- **Arbeitsordner** ist in beiden Fällen `~/fwm-release` auf dem Server: Dort liegen Paket und
  `apply-release.sh`, damit die Befehle für `sudo` kurz und immer gleich sind.

## sudo

`apply-release.sh` braucht root. Claude kann kein sudo-Passwort eingeben.

1. Prüfen, ob sudo ohne Passwort geht: `sudo -n true 2>/dev/null && echo sudo-ok`
   (per SSH: `ssh <host> 'sudo -n true 2>/dev/null && echo sudo-ok'`).
2. **Geht es:** Claude führt die Befehle selbst aus (das Update nur nach OK, siehe Schritt 5) und
   leitet die Ausgabe trotzdem mit `2>&1 | tee ~/fwm-release/<check|update>.log` in eine Datei.
3. **Geht es nicht, aber der Server hat den globalen sudo-Zeitstempel** (empfohlene Einrichtung,
   siehe unten; auf dem Backup-System seit 12/2026): Claude bittet den Nutzer, in einem zweiten
   Terminal `sudo -v` einzugeben, und prüft danach erneut mit Schritt 1. Die Anmeldung gilt
   15 Minuten für alle Terminals von `lb12admin`; jeder sudo-Aufruf verlängert sie.
   - Ein laufendes Update braucht danach kein gültiges sudo mehr: Geprüft wird nur beim Start.
     Check und Update deshalb zügig nacheinander starten, sonst erneut `sudo -v`.
4. **Geht es auch dann nicht:** Claude nennt dem Nutzer den **vollständigen Befehl** für das
   **zweite Terminal**, immer mit `2>&1 | tee` in eine Log-Datei, z.B.
   ```bash
   sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check 2>&1 | tee ~/fwm-release/check.log
   ```
   Der Nutzer meldet sich, wenn es durch ist; Claude liest die Log-Datei
   (`sed 's/\x1b\[[0-9;]*m//g' ~/fwm-release/check.log`, entfernt die Farbcodes) und wertet sie aus.
   - **Nicht** über `!` im Claude-Prompt: Dort hat sudo kein Terminal und bricht mit „Zum Lesen
     des Passworts ist ein Terminal erforderlich“ ab (auf dem Backup-System 12/2026 getestet).
5. Keine sudoers-Regeln anlegen oder ändern, um das Passwort zu umgehen. Fragt der Nutzer danach,
   die Einrichtung erklären; er führt sie selbst aus:
   - `sudo visudo -f /etc/sudoers.d/90-lb12admin` mit
     `Defaults:lb12admin timestamp_type=global, timestamp_timeout=15`. Ohne diese Zeile gilt
     ein `sudo -v` nur im Terminal, in dem es eingegeben wurde, und hilft Claude nicht.
   - Der Name `90-…` ist nötig: Manjaro hat `%wheel ALL=(ALL) ALL` in `10-installer`, bei
     mehreren passenden Einträgen gilt der zuletzt gelesene.
   - Danach `sudo visudo -c` (muss „parsed OK“ melden). Beim Einrichten ein Terminal mit
     `sudo -i` offen lassen. Rückgängig: `sudo rm /etc/sudoers.d/90-lb12admin`.
   - Davon abraten: `NOPASSWD: ALL` (dauerhaft root für jeden Prozess von `lb12admin`, auch für
     Claude) und Regeln nur für `apply-release.sh`. Die bringen kaum Schutz, weil das Skript
     die `update.sh` aus dem Paket als root ausführt. Auf dem Produktivsystem höchstens den
     globalen Zeitstempel.

## Ablauf

### 1. Eingaben klären

- **System:** Produktiv- oder Backup-System? Empfehlung: erst das Backup-System, dort im
  Browser prüfen, dann das Produktivsystem.
- **Paket:** Pfad zum `.tar.gz`. Pakete nie selbst neu bauen, ohne dass der Nutzer es will.
  - Im Repo: meist `feuerwehr-management/releases/feuerwehr-management-system_v<version>.tar.gz`.
  - **Bauen auf Wunsch** (z.B. „Release von support/1.5.0“): `create-release.sh` packt immer
    `HEAD` des Checkouts, in dem es liegt. Deshalb nicht den aktuellen Branch wechseln, sondern
    einen Worktree vom Remote-Stand anlegen, die Version kommt aus dessen `backend/package.json`:
    ```bash
    cd <repo-root>; git fetch origin
    git show origin/support/1.5.0:feuerwehr-management/webapp/backend/package.json | grep -m1 '"version"'
    WT=<scratchpad>/wt-release; git worktree add --detach "$WT" origin/support/1.5.0
    "$WT/feuerwehr-management/create-release.sh"
    mkdir -p ~/fwm-release && cp "$WT"/feuerwehr-management/releases/*.tar.gz ~/fwm-release/
    git worktree remove "$WT"
    ```
    Nennt der Nutzer eine Version, die es nicht gibt (z.B. „10.5.1“), die Version auf dem
    Branch nennen und weitermachen, wenn es offensichtlich ein Tippfehler ist.
  - Auf dem Server suchen (ohne sudo):
    ```bash
    find ~ /tmp /media /run/media -maxdepth 4 -name 'feuerwehr-management-system_v*.tar.gz' -printf '%TY-%Tm-%Td %p\n' 2>/dev/null | sort
    ```
    Mehrere Treffer: die höchste Version vorschlagen und bestätigen lassen.
  - Nichts gefunden: Der Nutzer kopiert das Paket auf den Server, z.B. vom Entwicklungsrechner
    `scp feuerwehr-management/releases/<paket>.tar.gz <host>:fwm-release/` oder per USB-Stick.
- **Installierte Version** (ohne sudo):
  `grep -m1 '"version"' /var/www/feuerwehrmanagement/backend/package.json`
  (maßgeblich ist `backend/`; ältere Installationen haben direkt unter
  `/var/www/feuerwehrmanagement` noch Reste wie `src/` und `package.json`, die ignorieren).
- **Zustand ohne sudo** erfassen: `pm2 ls` (der Prozess läuft unter `lb12admin`, nicht root),
  `curl -s http://127.0.0.1:3001/api/health`, `node -v`, `which soffice`.

### Backup-System: nächtlicher Restore

Auf dem Backup-System spielt `restore-auto.sh` jede Nacht (ca. 04:30) das neueste
`backups/daily/*.tar.gz` vom Produktivsystem ein: Datenbank, Uploads und **`backend/.env`**.
Wird das Backup-System vor dem Produktivsystem aktualisiert, läuft die neue Version danach mit
einem Dump der alten Version. Vorher prüfen:
```bash
for f in $(tar -tzf "$PKG" | grep 'deploy/migrate-'); do echo "== $f"; tar -xOzf "$PKG" "$f" | grep -iE '^\s*(ALTER|CREATE|DROP)'; done
```
- Nur `CREATE TABLE IF NOT EXISTS` (z.B. 1.4 → 1.5: `s2_*`): unkritisch. Der Dump ersetzt nur
  die alten Tabellen, die neuen bleiben, Datenmigrationen (z.B. br6) laufen beim Neustart erneut.
- `ALTER`/`DROP` an bestehenden Tabellen: Der Restore macht die Schemaänderung jede Nacht
  rückgängig und das Backend kann ausfallen. Dem Nutzer sagen; Produktivsystem zeitnah
  nachziehen oder den Restore-Cron bis dahin aussetzen (nur mit OK).
- Ändert die neue Version die `.env`, überschreibt der Restore das mit der alten `.env` vom
  Produktivsystem.

**Aufbewahrung:** `backup.sh` löscht in `backups/daily` alles, was älter als 30 Tage ist. Auf
dem Backup-System liegen dort die übertragenen Produktiv-Backups, oft weit älter (12/2026: 113
von 144, die das Produktivsystem selbst nicht mehr hat). Jedes Update ruft `backup.sh` zweimal
auf (`apply-release.sh` und `update.sh`). Vorher zählen:
```bash
find /var/www/feuerwehrmanagement/backups/daily -name 'feuerwehr_*.tar.gz' -mtime +30 | wc -l
```
Ist die Zahl größer als 0, den Nutzer fragen. Empfehlung: als `lb12admin` (ohne sudo) nach
`backups/archiv` verschieben, das `backup.sh` nicht anfasst:
```bash
B=/var/www/feuerwehrmanagement/backups; mkdir -p $B/archiv
find $B/daily -maxdepth 1 -name 'feuerwehr_*.tar.gz' -mtime +30 -exec mv -n {} $B/archiv/ \;
```
Am 06.12.2026 wurde so archiviert. Bei jedem weiteren Update auf dem Backup-System erneut prüfen.

### 2. Paket lesen, bevor etwas auf den Server geht

```bash
PKG=<pfad>; TOP=$(tar -tzf "$PKG" | head -1 | cut -d/ -f1)
tar -xOzf "$PKG" "$TOP/CHANGELOG.md" | sed -n '1,60p'   # ältere Pakete ohne CHANGELOG.md: webapp/frontend/src/config/changelog.ts
tar -xOzf "$PKG" "$TOP/deploy/UPDATE-MANJARO.md" | sed -n '1,200p'
```

Danach die installierte Version ermitteln (Schritt 4 zeigt sie ebenfalls) und in
`UPDATE-MANJARO.md` **alle Abschnitte zwischen installierter und neuer Version** lesen.
Dem Nutzer knapp zusammenfassen:
- was sich für die Benutzer ändert,
- welche **manuellen Schritte** `apply-release.sh` nicht erledigt. Beispiele:
  - 1.3 → 1.4: JWT-Secret in der `.env` und die nginx-Konfiguration,
  - neue Berechtigungen, die in den Gruppen freigeschaltet werden müssen.

Manuelle Schritte am Server nur mit ausdrücklicher Zustimmung ausführen. Die `.env` nie
ausgeben: höchstens Längen prüfen oder `grep -c` verwenden. Das gilt auch für `backup.sh`,
`restore.sh` und `restore-auto.sh` bis 1.5.0: Sie enthalten das DB-Passwort im Klartext. Nicht
mit `cat` oder breitem `grep` (z.B. nach `DB_PASS`) ausgeben, nur gezielt nach Zeilen ohne
Zugangsdaten suchen.

### 3. Arbeitsordner vorbereiten

```bash
# auf dem Server
mkdir -p ~/fwm-release
cp <skill-ordner>/apply-release.sh ~/fwm-release/
cp -n <paket> ~/fwm-release/        # entfällt, wenn es schon dort liegt
# per SSH vom Entwicklungsrechner
ssh <host> 'mkdir -p ~/fwm-release'
scp <paket> <skill-ordner>/apply-release.sh <host>:fwm-release/
```

Das Skript immer frisch aus dem Skill-Ordner kopieren, damit keine alte Fassung läuft.

### 4. Vorprüfung (ändert nichts)

```bash
# auf dem Server
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check
# per SSH
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --check'
```

Ohne sudo-Rechte für Claude (Abschnitt „sudo“) führt der Nutzer den Befehl im zweiten Terminal
mit `2>&1 | tee ~/fwm-release/check.log` aus.

- Bei `PRECHECK_FAILED` die `[FEHLER]`-Zeilen erklären und die Abhilfe nennen, die das Skript
  angibt (z.B. `sudo pacman -Syu nodejs npm`). Systempakete nur nach Rückfrage installieren.
- Warnungen (LibreOffice fehlt, pm2 nicht online, `NODE_ENV`) dem Nutzer nennen; sie blockieren
  das Update nicht.

### 5. Update ausführen – nur nach ausdrücklichem OK

Vor dem Start bestätigen lassen und dabei nennen:
- System und Versionssprung,
- Dauer ca. 10–20 Minuten, das Backend ist ca. 1 Minute nicht erreichbar,
- dass vorher automatisch ein Backup angelegt wird.

Ein OK für das Backup-System gilt nicht für das Produktivsystem.

```bash
# auf dem Server
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --yes
# per SSH
ssh -t <host> 'sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<paket>.tar.gz --yes'
```

- Führt Claude den Befehl selbst aus: direkt davor `sudo -n true` prüfen (beim globalen
  Zeitstempel ggf. den Nutzer um ein neues `sudo -v` bitten), dann mit `sudo -n` und
  `2>&1 | tee ~/fwm-release/update.log` im Hintergrund starten (`run_in_background`), weil er
  länger als 10 Minuten dauern kann, und auf die Benachrichtigung warten. `sudo -n` bricht ab,
  statt im Hintergrund auf ein Passwort zu warten.
- Führt der Nutzer ihn im zweiten Terminal aus: mit `2>&1 | tee ~/fwm-release/update.log`.
  Dazu der Hinweis, dass es 10–20 Minuten dauert und das Terminal bzw. die SSH-Verbindung so
  lange offen bleiben muss. Danach liest Claude `update.log`; die letzte Zeile ist `RESULT:`.
- Nach einem Abbruch die gleiche Version erneut einspielen: `--allow-same`.
  - Das ist sicher: Die SQL-Migrationen sind idempotent, und Datenmigrationen laufen nur einmal.

### 6. Ergebnis auswerten

**`UPDATED`:** Dem Nutzer melden:
- Version alt → neu,
- Backup-Datei und Protokollpfad,
- die Datenmigrationen aus der Ausgabe.

Danach die Browser-Prüfung aus dem passenden Abschnitt „Prüfen“ von `UPDATE-MANJARO.md`
nennen. Mindestens:
1. Mit Strg+F5 neu laden und anmelden.
2. Im Dialog „Über diese Anwendung“ steht die neue Version.
3. Ein PDF erzeugen (prüft LibreOffice).

**`UPDATE_FAILED`:** Die Zeilen am Ende des Protokolls lesen (das Skript gibt sie aus). Nicht
blind wiederholen. Typische Ursachen:

| Meldung | Ursache / Abhilfe |
| --- | --- |
| `npm ci` … `ENOSPC` / `ENOMEM` | Platz bzw. Speicher; aufräumen, dann `--allow-same` |
| `npm ci` … Netzwerkfehler | Registry nicht erreichbar; später `--allow-same` |
| `Script input, only 1 must be provided` | altes `update.sh` lief; kann mit `apply-release.sh` nicht passieren, sonst Skript aus dem Paket kopieren |
| SQL-Fehler bei `prisma db execute` | Migration und Datenbankstand prüfen, Ausgabe dem Nutzer zeigen; nicht von Hand ins Schema eingreifen ohne OK |
| `ABORTED` nach `MySQL-Dump fehlgeschlagen` (Backup vor dem Update) | Nichts aktualisiert. `backup.sh` verschluckt den Fehler (`2>/dev/null`). Mit den Werten aus `DATABASE_URL` von Hand testen, Passwort nur über `MYSQL_PWD` und nie ausgeben: `mysqldump --no-data … >/dev/null`. Ursache 12/2026 auf dem Backup-System: das 1.4.x-`backup.sh` nutzte ein fest eingetragenes Passwort statt dem aus `DATABASE_URL`. `apply-release.sh` installiert seitdem `backup.sh`/`restore.sh` aus dem Paket vor dem Backup |
| `JWT_ACCESS_SECRET ist …` im pm2-Log | `.env` korrigieren (UPDATE-MANJARO.md, 1.4.0 Schritt 3), dann `pm2 reload feuerwehr-backend` |

**`VERIFY_FAILED`:** Ausgeben lassen:
- `pm2 logs feuerwehr-backend --lines 80 --nostream`,
- `curl -s http://127.0.0.1:3001/api/health`.

Mit dem Nutzer entscheiden: korrigieren oder Rollback.

### 7. Rollback (nur auf Wunsch)

Erst den Abschnitt „Rollback“ der neuen Version in `UPDATE-MANJARO.md` lesen. Er sagt, ob ein
Datenbank-Restore nötig ist. Bei 1.5.0 → 1.4.1 ist keiner nötig, bei 1.4.0 → 1.3.x schon.

```bash
# falls nötig: Datenbank und Uploads aus dem Pre-Update-Backup (interaktiv, Nutzer führt aus;
# Rückfragen im Skript gehen nicht über Claude, daher in einem eigenen Terminal)
sudo bash /var/www/feuerwehrmanagement/scripts/restore.sh
# Programmstand: altes Paket einspielen; apply-release.sh nimmt dessen update.sh
sudo bash ~/fwm-release/apply-release.sh ~/fwm-release/<altes-paket>.tar.gz --yes --allow-downgrade
```

## Änderungen an `apply-release.sh`

Das Skript läuft mit `set -o pipefail`. Keine `echo "$VAR" | grep -q …`- oder
`cmd | grep -q …`-Bedingungen verwenden: `grep -q` endet beim ersten Treffer, der Schreiber
stirbt an SIGPIPE (141), und die Pipeline gilt als fehlgeschlagen. Ab ca. 40 KB Eingabe
passiert das zuverlässig. So hatte die Vollständigkeitsprüfung gültige 1.5.1-Pakete
abgelehnt, und die Prüfung auf fremde Pfade war wirkungslos. Stattdessen `grep -q … <<<"$VAR"`
oder das Ergebnis in eine Variable lesen. Nach Änderungen ohne root testen:
```bash
sed 's/^\[\[ \$EUID -ne 0 \]\].*$/:/' apply-release.sh > <scratchpad>/noroot.sh
bash <scratchpad>/noroot.sh <paket>.tar.gz --check   # pm2-Status zeigt ohne root 'unknown'
```

## Regeln

- Kein `--yes` ohne Zustimmung im aktuellen Gespräch, auch nicht nach einem erfolgreichen `--check`.
- Backups nie löschen. Nur `/opt/feuerwehr-releases` räumt das Skript selbst auf (die letzten drei bleiben).
- Keine Passwörter, Secrets oder `.env`-Inhalte ausgeben oder in Befehle schreiben.
- `update.sh` nicht von Hand mit einem anderen Quellordner aufrufen, solange `apply-release.sh` reicht.
- Nach dem Update keine Testdaten anlegen. Übungslagen o.ä. nur, wenn der Nutzer es will, und danach wieder löschen.
