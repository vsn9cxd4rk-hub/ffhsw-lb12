# Update-Anleitung (Manjaro Linux)

- [Update 1.5.x auf 1.5.3](#update-15x-auf-153) – aktuelle Version
- [Update 1.5.x auf 1.5.2](#update-15x-auf-152)
- [Update 1.5.0 auf 1.5.1](#update-150-auf-151)
- [Update 1.4.x auf 1.5.0](#update-14x-auf-150) – wer noch auf 1.4.x ist: diese Anleitung mit
  dem 1.5.3-Quellcode durchführen
- [Update 1.3.x auf 1.4.0](#update-13x-auf-140) – wer noch auf 1.3.x ist: diese Anleitung direkt
  mit dem 1.5.0-Quellcode durchführen (`update.sh` spielt beide Migrationen ein), zusätzlich
  „Was sich ändert“ und Schritt 5 der 1.5.0-Anleitung beachten

Pfade in dieser Anleitung: Installation unter `/var/www/feuerwehrmanagement`, neuer Quellcode
(entpacktes Release-Paket oder Git-Checkout) unter `/pfad/zum/projekt`. Gilt für Produktiv-
und Backup-System.

Release-Paket entpacken:

```bash
tar -xzf feuerwehr-management-system_v1.5.3.tar.gz -C /tmp
# /pfad/zum/projekt ist dann /tmp/feuerwehr-management-system_v1.5.3
```

---

## Update 1.5.x auf 1.5.3

Behebt Anzeigefehler in der Einsatzstatistik und enthält Sicherheitsupdates von Bibliotheken
(u. a. DOMPurify, siehe `CHANGELOG.md`). Keine Schemaänderung, keine neuen Abhängigkeiten.
Dauer ca. 10 Minuten.

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zum/projekt
```

Wer von 1.5.0 oder 1.5.1 kommt, bekommt damit auch die Änderungen aus 1.5.2: vorher
[„Was sich ändert“ unter 1.5.2](#update-15x-auf-152) lesen (DB-Passwort nur aus `DATABASE_URL`,
Backup-System: nächtlicher Restore).

Danach im Browser (Strg+F5) anmelden: Im Dialog „Über diese Anwendung“ steht Version 1.5.3.
Unter Statistik zeigt „Einsatzergebnis“ Anteile wie „33,3 %“.

Rollback: `update.sh` mit dem 1.5.2-Quellcode ausführen, kein Datenbank-Restore nötig.

---

## Update 1.5.x auf 1.5.2

Nur Betrieb: Backup, Wiederherstellung und Update. Keine Schemaänderung, keine neuen
Abhängigkeiten, die Oberfläche ändert sich nicht. Dauer ca. 10 Minuten.

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zum/projekt
```

Was sich ändert:

- `backup.sh`, `restore.sh` und `restore-auto.sh` lesen das DB-Passwort **nur noch aus
  `DATABASE_URL`** in `backend/.env`, ein fest eingetragenes Passwort gibt es nicht mehr. Vorher
  prüfen, dass die Anwendung läuft: Dann stimmt `DATABASE_URL`, und die Skripte funktionieren.
- `update.sh` bricht ab, wenn das Backup vorher scheitert, und nimmt dafür das `backup.sh` aus
  dem neuen Quellcode. Die Meldung von `mysqldump` steht dann in der Ausgabe.
- **Backup-System:** `update.sh` ersetzt einen installierten nächtlichen Restore
  (`scripts/restore-auto.sh`, `/usr/local/sbin/feuerwehr-restore-auto.sh`). Ein dort von Hand
  eingetragenes Passwort entfällt; die alte Fassung bleibt als `restore-auto.sh.bak-<Datum>`.
  Am Morgen nach dem Update `/var/log/feuerwehrmanagement/restore-auto.log` prüfen: erwartet
  „Automatischer Restore erfolgreich abgeschlossen“. Der neue Restore prüft die Anmeldung an der
  Datenbank, bevor er das Backend stoppt.
- **Aufbewahrung (Backup-System):** `backup.sh` löscht in `backups/daily` Dateien, die älter als
  30 Tage sind, also auch übertragene Produktiv-Backups. Ältere Backups vor dem Update z.B.
  nach `backups/archiv` verschieben.

Danach im Browser (Strg+F5) anmelden: Im Dialog „Über diese Anwendung“ steht Version 1.5.2.

Rollback: `update.sh` mit dem 1.5.1-Quellcode ausführen, kein Datenbank-Restore nötig. Auf dem
Backup-System danach die `.bak`-Fassung von `restore-auto.sh` zurückkopieren.

---

## Update 1.5.0 auf 1.5.1

Fehlerbehebungen, keine Schemaänderung, keine neuen Abhängigkeiten. Dauer ca. 10 Minuten.

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zum/projekt
```

`update.sh` legt vorher ein Backup an, baut Backend und Frontend und kopiert die Skripte
(`backup.sh`/`restore.sh` lesen das DB-Passwort jetzt aus `DATABASE_URL`). Danach im Browser
(Strg+F5) anmelden: Im Dialog „Über diese Anwendung“ steht Version 1.5.1.

Rollback: `update.sh` mit dem 1.5.0-Quellcode ausführen, kein Datenbank-Restore nötig.

---

## Update 1.4.x auf 1.5.0

Dauer ca. 15 Minuten (vor allem `npm ci` und die Builds), das Backend ist dabei ca. 1 Minute
nicht erreichbar.

### Was sich ändert

Für die Benutzer:

- Neues Modul **S2 Lage** (Lagebericht, Lagekarte, Meldungseingang, Kräfte) für die TEL.
  Sichtbar nur mit der neuen Berechtigung „S2-Lage führen“ (br6). Gruppen mit
  „Gruppenführer“ im Namen bekommen sie automatisch, weitere Gruppen unter
  Einstellungen → Berechtigungsgruppen.
- Die Oberfläche startet schneller (Seiten werden erst beim Öffnen geladen). Sonst bleibt
  sie gleich; Browser-Anforderungen wie in 1.4 (Chrome/Edge ab 111, Firefox ab 128,
  Safari ab 16.4).

Für den Betrieb:

| Bereich | Änderung | Wer erledigt es |
| --- | --- | --- |
| Node.js | mindestens **22.12** (1.4.1: 22.0); empfohlen 24 LTS | Schritt 2 (manuell, falls nötig) |
| `update.sh` | **muss vor dem Update ersetzt werden.** Das installierte Skript aus 1.4.x bricht mit Prisma 7 ab (`prisma db execute --schema` gibt es nicht mehr) und kennt die Migrationen `migrate-1.4.*` nicht. | Schritt 3 (manuell, Pflicht) |
| Datenbank | sechs neue Tabellen `s2_*` | `update.sh` (`deploy/migrate-1.4.1-to-1.5.0.sql`, idempotent) |
| Daten | Berechtigung br6 für Gruppen mit „Gruppenführer“ im Namen | automatisch beim ersten Backend-Start |
| Backend-Dateien | Vorlagen, taktische Zeichen und Adressverzeichnis unter `backend/assets/s2/` | `update.sh` (kopiert das Backend komplett) |
| LibreOffice | wird wie bisher für PDF-Berichte gebraucht, jetzt auch für die Lagekarte als PDF | nichts zu tun, wenn PDF-Berichte schon funktionieren |
| `.env`, nginx | keine Änderung | – |

### Schritt 1: Backup erstellen

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/backup.sh
ls -lh /var/www/feuerwehrmanagement/backups/ | tail -3
```

### Schritt 2: Node.js prüfen

```bash
node -v
```

Ausgabe `v22.12` oder höher (z.B. `v24.x`): weiter mit Schritt 3. Sonst aktualisieren:

```bash
sudo pacman -Syu nodejs npm
node -v
```

### Schritt 3: neues `update.sh` installieren (Pflicht)

`update.sh` ersetzt sich zwar am Ende jedes Laufs selbst, der Lauf selbst geschieht aber noch
mit dem alten Skript. Deshalb vorher kopieren:

```bash
sudo cp /pfad/zum/projekt/deploy/scripts/update.sh /var/www/feuerwehrmanagement/scripts/update.sh
sudo chmod +x /var/www/feuerwehrmanagement/scripts/update.sh
grep -c "migrate-1.4" /var/www/feuerwehrmanagement/scripts/update.sh   # erwartet: 1
```

Wird dieser Schritt vergessen, bricht das alte Skript nach dem Bauen des Backends mit
`Script input, only 1 must be provided` ab: Der neue Backend-Code liegt dann schon im
Programmordner, die Datenbank ist aber nicht migriert und das laufende Backend nicht neu
gestartet. In dem Fall Schritt 3 nachholen und Schritt 4 einfach erneut ausführen.

### Schritt 4: Anwendung aktualisieren

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zum/projekt
```

Das Skript prüft Node.js, legt ein Backup an, installiert die Abhängigkeiten nach Lockfile
(`npm ci`), erzeugt den Prisma-Client, baut Backend und Frontend, führt alle SQL-Migrationen
ab 1.3.x aus (idempotent, bereits eingespielte ändern nichts) und startet das Backend neu.

### Schritt 5: Prüfen

```bash
# Backend läuft
pm2 status feuerwehr-backend
curl -s http://localhost/api/health   # {"status":"ok",...}

# Datenmigration br6: "Datenmigration migration.permissionBits.s2: ... Gruppe(n) erhielten br6"
pm2 logs feuerwehr-backend --lines 200 --nostream | grep "permissionBits.s2"

# Sechs S2-Tabellen vorhanden
mysql -u FFWVSLB12 -p FFWVSLB12 -e "SHOW TABLES LIKE 's2_%';"
```

Im Browser (Strg+F5, damit die neue Oberfläche geladen wird):

1. Anmelden; im Dialog „Über diese Anwendung“ steht Version 1.5.0.
2. Als Gruppenführer (oder Admin) erscheint im Menü **S2 Lage**. Eine Übungslage anlegen,
   einen Lagebericht anlegen und die **Lagekarte als PDF** exportieren (prüft LibreOffice).
   Die Übungslage danach wieder löschen.
3. Einstellungen → Berechtigungsgruppen: Weitere Gruppen, die die Lage führen sollen, bei
   „S2-Lage führen“ freischalten.

Startet das Backend nicht: `pm2 logs feuerwehr-backend`. Meldung `DATABASE_URL ist nicht
gesetzt` heißt, dass `backend/.env` fehlt oder nicht lesbar ist.

### Backup-System

Auf dem Backup-Rechner Schritt 2 bis 4 ausführen. Der nächtliche Restore bringt danach die
S2-Tabellen und die br6-Berechtigungen vom Produktivsystem mit. Läuft der Restore noch mit
einem Dump von vor dem Update, legt der nächste Lauf von `update.sh` oder das erneute
Einspielen von `deploy/migrate-1.4.1-to-1.5.0.sql` die Tabellen wieder an.

### Rollback auf 1.4.1

Ein Datenbank-Restore ist nicht nötig: 1.4.1 ignoriert die neuen Tabellen und das Bit br6.
Zurück geht es mit dem **`update.sh` aus dem 1.4.1-Quellcode** (das neue Skript ruft
`prisma db execute` ohne `--schema` auf, das versteht das Prisma 6 von 1.4.1 nicht):

```bash
sudo cp /pfad/zu/1.4.1/deploy/scripts/update.sh /var/www/feuerwehrmanagement/scripts/update.sh
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zu/1.4.1
```

Wer die Lagen trotzdem entfernen will: Datenbank aus dem Backup von Schritt 1 mit
`restore.sh` zurückspielen.

---

## Update 1.3.x auf 1.4.0

Dauer ca. 15–20 Minuten, das Backend ist dabei ca. 1 Minute nicht
erreichbar.

### Was sich ändert

Für die Benutzer:

- Neue Berechtigungen „Veranstaltungen pflegen“ und „Ausbildung pflegen“. Gruppen mit
  Einsatz-Berechtigung bekommen sie automatisch, alle anderen sehen Veranstaltungen und
  Ausbildung nur noch lesend.
- Vom Administrator vergebene Passwörter und das frühere Standardpasswort `Admin123!` müssen
  beim nächsten Login geändert werden.
- Die Anmeldung endet erst nach 7 Tagen **ohne Nutzung** (vorher fest 7 Tage nach dem Login,
  auch mitten in der Arbeit). Lange offene Dialoge (z.B. Geräteprüfung) verlieren ihre
  Eingaben nicht mehr, wenn der Server kurz nicht erreichbar ist.
- Einsätze: Alarmzeit, Ausgerückt, Eingetroffen und Eingerückt werden nur noch pro Fahrzeug
  im Tab „Fahrzeugzeiten“ erfasst. Im Einsatzbericht ist das Feld „Einsatzleiter“ jetzt
  befüllt; ist der Ersteller nur Einheitenführer, wird der Einsatzleiter auf der
  Details-Seite eingetragen. Bestehende Einsätze mit Rolle „Einheitenführer“ zeigen das neue
  Feld leer an und lassen sich erst nach dem Eintragen wieder speichern.
- Der Tab „Bericht“ beim Einsatz entfällt (der Einsatzbericht wird aus den Details erzeugt).
  Wer dort Freitext gepflegt hat: Die Texte bleiben in der Datenbank erhalten, siehe
  Prüfabfrage in Schritt 1.
- **Browser:** Chrome/Edge ab 111, Firefox ab 128, Safari ab 16.4. Rechner mit Windows 7/8
  (Chrome 109) zeigen die Oberfläche nicht mehr korrekt an.

Für den Betrieb:

| Bereich | Änderung | Wer erledigt es |
| --- | --- | --- |
| Node.js | mindestens Version 22.12 (empfohlen: 24 oder 26 LTS) | Schritt 2 (manuell, falls nötig) |
| `.env` | `JWT_ACCESS_SECRET` muss zufällig und mindestens 32 Zeichen lang sein, sonst startet das Backend nicht. `JWT_REFRESH_SECRET` wird nicht verwendet und kann entfallen. | Schritt 3 (manuell) |
| Datenbank | neue Spalten `users.mustChangePassword` und `operations.commanderName` | `update.sh` (`deploy/migrate-1.3.x-to-1.4.0.sql`) |
| Daten | Berechtigungen br4/br5 setzen, Konten mit Standardpasswort markieren, Upload-Pfade relativ zu `UPLOAD_PATH` speichern | automatisch beim ersten Backend-Start |
| nginx | `/uploads/` wird nicht mehr direkt ausgeliefert (nur noch angemeldet über die API), zusätzliche Security-Header | Schritt 5 (manuell) |
| E2E-Tests | Admin-Passwort kommt aus `E2E_ADMIN_PASSWORD` | nur wer Playwright nutzt |

### Produktivsystem

#### Schritt 1: Backup erstellen

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/backup.sh
ls -lh /var/www/feuerwehrmanagement/backups/ | tail -3
```

`update.sh` legt in Schritt 4 zusätzlich ein Backup an. Das hier ist der Stand für ein Rollback.

Optional: Gibt es Freitexte aus dem entfallenden Tab „Bericht“? Ausgabe `0` heißt, nichts
geht verloren; sonst die Texte bei Bedarf in die Einsatzdetails übernehmen.

```bash
mysql -u FFWVSLB12 -p FFWVSLB12 -e "SELECT COUNT(*) FROM operation_reports WHERE TRIM(content) <> '';"
```

#### Schritt 2: Node.js prüfen

```bash
node -v
```

Ausgabe `v22.12` oder höher: weiter mit Schritt 3. Sonst aktualisieren:

```bash
sudo pacman -Syu nodejs npm
node -v
```

`update.sh` bricht mit einer Meldung ab, wenn die Version zu alt ist.

#### Schritt 3: `.env` prüfen

```bash
sudo nano /var/www/feuerwehrmanagement/backend/.env
```

1. **`JWT_ACCESS_SECRET`** muss gesetzt, mindestens 32 Zeichen lang und kein Platzhalter sein
   (enthält nicht `change-me` oder `change-in-production`). Länge prüfen:

   ```bash
   sudo grep '^JWT_ACCESS_SECRET=' /var/www/feuerwehrmanagement/backend/.env | cut -d= -f2- | tr -d '\n' | wc -c
   ```

   Ist der Wert ungültig, ein neues Secret erzeugen und eintragen:

   ```bash
   openssl rand -base64 48
   ```

   Ein neues Secret meldet nur die gerade laufenden Access-Tokens ab (15 Minuten Gültigkeit);
   die Benutzer bleiben über ihre Sitzung angemeldet.

2. **`JWT_REFRESH_SECRET`**: Zeile löschen (wird nicht verwendet, stört aber auch nicht).

3. **`NODE_ENV=production`** muss gesetzt sein, sonst sind die Anmelde-Sperren gegen
   Passwort-Raten aus.

4. **`UPLOAD_PATH`** zeigt auf den Upload-Ordner, üblicherweise
   `/var/www/feuerwehrmanagement/uploads`. Bitte nicht ändern: Die Pfade in der Datenbank
   werden in Schritt 4 relativ zu diesem Ordner umgestellt.

5. Optional `COOKIE_SECURE=false` ergänzen (Standard). Nur auf `true` setzen, wenn ein
   TLS-Proxy davor steht, der `X-Forwarded-Proto` nicht weitergibt.

#### Schritt 4: Anwendung aktualisieren

```bash
sudo bash /var/www/feuerwehrmanagement/scripts/update.sh /pfad/zum/projekt
```

Das Skript prüft Node.js, legt ein Backup an, installiert die Abhängigkeiten exakt nach
Lockfile (`npm ci`), baut Backend und Frontend, führt die SQL-Migrationen
(`deploy/migrate-1.3.x-to-1.4.0.sql`) aus (idempotent) und startet das Backend neu.

> Ältere `update.sh`-Versionen (1.3.x) fallen bei der Migration auf `prisma db push` zurück,
> das an `events.bswData` scheitert. Das Skript aktualisiert sich zwar selbst, aber erst am
> Ende des Laufs. Deshalb das neue Skript aus dem Quellcode verwenden:
>
> ```bash
> sudo cp /pfad/zum/projekt/deploy/scripts/update.sh /var/www/feuerwehrmanagement/scripts/update.sh
> ```
>
> und danach den Befehl oben ausführen.

Beim ersten Start von 1.4.0 laufen einmalig automatisch:

- Gruppen mit Einsatz-Berechtigung (br2) erhalten „Veranstaltungen pflegen“ (br4) und
  „Ausbildung pflegen“ (br5).
- Konten mit dem früheren Standardpasswort werden für den Passwortwechsel markiert.
- Dateipfade der Uploads werden relativ zu `UPLOAD_PATH` gespeichert, z.B.
  `templates/123-Vorlage.docx` statt `/var/www/feuerwehrmanagement/uploads/templates/...`.
  Damit funktioniert ein Datenbank-Dump auf jedem System, auf das der Upload-Ordner
  mitkopiert wird (Backup-System, Docker, lokale Entwicklung).

Jede Datenmigration wird in der Tabelle `settings` vermerkt und läuft nie ein zweites Mal.

#### Schritt 5: nginx anpassen

```bash
# Security-Header-Snippet installieren
sudo mkdir -p /etc/nginx/snippets
sudo cp /pfad/zum/projekt/deploy/nginx/security-headers.conf /etc/nginx/snippets/feuerwehr-security-headers.conf

# Vorhandene Konfiguration finden (feuerwehrmanagement.conf oder feuerwehr.conf)
ls /etc/nginx/conf.d/
```

Die vorhandene Konfigurationsdatei durch `deploy/nginx/feuerwehr.conf` ersetzen (Dateiname
beibehalten, damit nicht zwei Konfigurationen Port 80 belegen) und `server_name` wieder
eintragen:

```bash
sudo cp /etc/nginx/conf.d/feuerwehrmanagement.conf /root/feuerwehrmanagement.conf.bak
sudo cp /pfad/zum/projekt/deploy/nginx/feuerwehr.conf /etc/nginx/conf.d/feuerwehrmanagement.conf
sudo nano /etc/nginx/conf.d/feuerwehrmanagement.conf
sudo nginx -t && sudo systemctl reload nginx
```

Wer die bestehende Datei lieber von Hand anpasst: den Block `location /uploads/ { ... }`
entfernen und die `include`-Zeilen für das Snippet wie in der Vorlage ergänzen.

#### Schritt 6: Prüfen

```bash
# Backend läuft
pm2 status feuerwehr-backend

# Datenmigrationen beim Start: drei Zeilen "Datenmigration migration....", mit 1.5.0 vier
pm2 logs feuerwehr-backend --lines 100 --nostream | grep Datenmigration

# Security-Header werden gesetzt
curl -sI http://localhost/ | grep -i content-security-policy

# Kein /uploads/-Block mehr vorhanden: Ausgabe muss überall 0 sein
sudo grep -c "location /uploads" /etc/nginx/conf.d/*.conf

# Uploads sind ohne Anmeldung nicht mehr erreichbar: erwartet 404
curl -s -o /dev/null -w '%{http_code}\n' http://localhost/uploads/
```

Erwartet wird bei den Upload-Pfaden z.B.
`Datenmigration migration.uploadPaths.relative: umgestellt (templates: 8, operation_documents: 11, ...)`.

Im Browser (Strg+F5, damit die neue Oberfläche geladen wird):

1. Anmelden. Konten mit dem früheren Standardpasswort werden zum Passwortwechsel aufgefordert.
2. Ein vorhandenes Dokument herunterladen (z.B. Einsatzbericht oder Prüfprotokoll).
3. Einen Einsatzbericht oder Kräftenachweis erzeugen (prüft die Vorlagen-Pfade).
4. Einstellungen → Berechtigungsgruppen: Gruppen mit Einsatz-Berechtigung haben auch
   „Veranstaltungen pflegen“ und „Ausbildung pflegen“.
5. Im Dialog „Über diese Anwendung“ steht Version 1.4.0, ein Klick auf die Versionsnummer
   zeigt die Änderungen.

Startet das Backend nicht, steht der Grund im Log (`pm2 logs feuerwehr-backend`),
typischerweise `JWT_ACCESS_SECRET ist ...` (zurück zu Schritt 3).

#### Optional: Backend-Tests auf dem Server

```bash
sudo -u lb12admin bash /var/www/feuerwehrmanagement/scripts/run-backend-tests.sh /pfad/zum/projekt
```

`backup-integrity.test.ts` listet Datenbankeinträge, deren Datei im Upload-Ordner fehlt.

### Backup-System

Der automatische Restore überträgt Datenbank, Uploads und `.env` vom Produktivsystem, aber
weder den Programmcode noch die nginx-Konfiguration. Auf dem Backup-Rechner deshalb:

1. Schritt 2 (Node.js prüfen).
2. Schritt 4 (Anwendung aktualisieren, gegebenenfalls vorher `update.sh` kopieren).
3. Schritt 5 (nginx anpassen).

Schritt 3 entfällt, sobald nach dem Update des Produktivsystems ein Restore gelaufen ist:
Secret, neue Spalte und umgestellte Pfade kommen mit dem Backup. Weicht `UPLOAD_PATH` auf
dem Backup-System ab, ist das ab 1.4.0 kein Problem mehr.

Spielt ein Restore noch einen Dump von **vor** dem Update ein (absolute Pfade, kein
Migrationsvermerk), stellt der nächste Backend-Start die Pfade dort ebenfalls um. Auch ohne
Umstellung funktionieren Downloads: Absolute Altpfade werden zur Laufzeit über die
Ordnerstruktur (`templates/`, `operations/<id>/`, ...) auf das lokale `UPLOAD_PATH`
abgebildet.

### Rollback

```bash
# Backup aus Schritt 1 wiederherstellen (Datenbank und Uploads)
sudo bash /var/www/feuerwehrmanagement/scripts/restore.sh

# nginx-Konfiguration zurücksetzen
sudo cp /root/feuerwehrmanagement.conf.bak /etc/nginx/conf.d/feuerwehrmanagement.conf
sudo nginx -t && sudo systemctl reload nginx
```

Den alten Programmstand anschließend mit `update.sh` aus dem 1.3.x-Quellcode einspielen.

Der Datenbank-Restore ist Pflicht: 1.3.x versteht die relativen Upload-Pfade nicht
(Downloads und Vorlagen würden mit „Datei nicht gefunden“ scheitern). Die Spalte
`mustChangePassword` stört 1.3.x nicht.

---

# Ältere Update-Anleitung: Mängel/Reparaturen für Fahrzeuge (Manjaro Linux)

## Überblick

Dieses Update erweitert das Mängel- und Reparatursystem:
- Mängel und Reparaturen können jetzt auch für **Fahrzeuge** und **"Sonstige"** erfasst werden
- Neues Feld `subject` speichert den Fahrzeugnamen oder "Sonstige"
- `articleId` wird nullable (bestehende Daten bleiben erhalten)

---

## Voraussetzungen

- Zugriff auf den Produktivserver (SSH)
- MySQL/MariaDB Root- oder FFWVSLB12-Zugang
- Die aktualisierte Codebasis (git pull oder manueller Upload)

---

## Schritt 1: Backup erstellen

```bash
# WICHTIG: Vor jedem Update ein Backup!
mysqldump -u FFWVSLB12 -p FFWVSLB12 > /var/www/feuerwehrmanagement/backups/backup-pre-migration-$(date +%Y%m%d-%H%M).sql
echo "Backup erstellt: $(ls -la /var/www/feuerwehrmanagement/backups/backup-pre-migration-*.sql | tail -1)"
```

---

## Schritt 2: Datenbank-Migration ausführen

```bash
# Migrationsskript ausführen
mysql -u FFWVSLB12 -p FFWVSLB12 < /pfad/zum/projekt/deploy/migrate_defects_nullable.sql
```

Erwartete Ausgabe (Verifizierung):
```
+------------------+--------+-------------+-------------+
| tabelle          | anzahl | mit_artikel | mit_subject |
+------------------+--------+-------------+-------------+
| article_defects  |      5 |           5 |           0 |
| article_repairs  |      2 |           2 |           0 |
+------------------+--------+-------------+-------------+
```

- `mit_artikel`: Alle bestehenden Einträge behalten ihre articleId
- `mit_subject`: 0 bei bestehenden Daten (neue Fahrzeug-Mängel werden hier gezählt)

---

## Schritt 3: Backend aktualisieren

```bash
# Als lb12admin oder mit sudo
cd /var/www/feuerwehrmanagement/backend

# Neuen Quellcode kopieren/pullen
cp -r /pfad/zum/projekt/webapp/backend/src/* ./src/
cp -r /pfad/zum/projekt/webapp/backend/prisma/* ./prisma/

# Dependencies aktualisieren (falls package.json geändert)
npm install

# Prisma Client neu generieren (Schema hat sich geändert)
npm run prisma:generate

# TypeScript kompilieren
npm run build

# Backend neustarten
pm2 restart feuerwehr-backend
pm2 logs feuerwehr-backend --lines 5
```

---

## Schritt 4: Frontend aktualisieren

```bash
cd /pfad/zum/projekt/webapp/frontend

# Dependencies installieren
npm install

# Produktions-Build erstellen
npm run build

# Build-Output kopieren
cp -r dist/* /var/www/feuerwehrmanagement/frontend/
```

---

## Schritt 5: Verifizierung

1. Browser öffnen → Einloggen
2. **Mängel-Seite** aufrufen → "Neuer Mangel" klicken
3. Im Artikel-Auswahl-Dialog prüfen:
   - Geräteklasse-Filter funktioniert
   - Unterklasse-Filter funktioniert
   - "Ohne Geräteklasse" zeigt ungefilterte Artikel
   - **Fahrzeuge** sind als eigene Optgroup sichtbar
   - **Sonstige** ist als Option sichtbar
4. Einen Mangel für ein Fahrzeug anlegen → Speichern
5. In der Mängel-Liste prüfen: Fahrzeugname wird angezeigt
6. **Bestehende Mängel** (für Artikel) sind weiterhin sichtbar und bearbeitbar

---

## Rollback (falls nötig)

```bash
# Backup wiederherstellen
mysql -u FFWVSLB12 -p FFWVSLB12 < /var/www/feuerwehrmanagement/backups/backup-pre-migration-YYYYMMDD-HHMM.sql

# Alten Code wiederherstellen und neu bauen
# (Git: git checkout <alter-commit>)
```

---

## Was ändert sich für den Benutzer?

| Vorher | Nachher |
|--------|---------|
| Mängel nur für Bestandsliste-Artikel | Mängel auch für Fahrzeuge und "Sonstige" |
| Einfaches Dropdown (400+ Artikel) | Filter nach Geräteklasse + Unterklasse |
| - | Fahrzeuge als eigene Auswahl-Kategorie |
| - | "Sonstige" als Freitext-Option |

---

*Erstellt: April 2026*
