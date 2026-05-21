# DB-Manager

Web-Applikation zur Verwaltung mehrerer Datenbank-Instanzen auf einem Server.

Unterstuetzte Typen:

- MariaDB
- MySQL
- PostgreSQL
- MongoDB
- InfluxDB
- Prometheus

Funktionen:

- Instanzen anlegen, bearbeiten, loeschen
- Verbindungen testen
- Tabellen/Collections anzeigen
- Daten einsehen und Querys direkt ausfuehren (aehnlich phpMyAdmin)
- Wichtige Server- und DB-Metriken anzeigen

## Projektstruktur

- `apps/api`: Express API fuer Instanzverwaltung, Explorer und Metriken
- `apps/web`: React Frontend

## Voraussetzungen

- Node.js 20+
- NPM 10+
- Docker + Docker Compose (fuer den Containerbetrieb)
- Zugriff vom Host auf die jeweiligen Datenbankserver

## Starten

1. Abhaengigkeiten installieren:

```bash
npm install
```

2. Beide Apps starten:

```bash
npm run dev
```

Danach:

- Frontend: http://localhost:5173
- API: http://localhost:4000

## Docker (alles containerisiert)

Mit Docker Compose werden gestartet:

- Web UI (Nginx): `http://localhost:8000`
- API: `http://localhost:4000`

Hinweis:

- Datenbank-Container werden **nicht** automatisch gestartet.
- Neue DB-Container (MariaDB/MySQL/PostgreSQL/MongoDB/InfluxDB/Prometheus) werden erst beim Anlegen einer Instanz in der Web-App erstellt.
- Dadurch sind mehrere Instanzen mit unterschiedlichen Host-Ports moeglich.

Starten:

```bash
docker compose up -d --build
```

Status pruefen:

```bash
docker compose ps
```

Stoppen:

```bash
docker compose down
```

Mit Loeschen aller Volumes (kompletter Daten-Reset):

```bash
docker compose down -v
```

## Makefile (Docker-Workflow)

```bash
make up
make down
make logs
make clean-volumes
make demo-data
```

Mit `make help` werden alle verfuegbaren Build/Start/Cleanup-Befehle angezeigt.

### Demo-Daten fuer Tests

Mit folgendem Befehl werden Beispiel-Instanzen erstellt (falls noch nicht vorhanden)
und mit Testdaten befuellt:

```bash
make demo-data
```

Erzeugt werden:

- `demo-mariadb` (Tabellen `customers`, `orders`)
- `demo-mysql` (Tabellen `customers`, `orders`)
- `demo-postgres` (Tabellen `customers`, `orders`)
- `demo-mongo` (Collections `customers`, `orders`)
- `demo-influx` (Bucket `demo-bucket`, Measurements `customers`, `orders`)
- `demo-prometheus` (eingebaute Metrics, z. B. `up`, `prometheus_build_info`)

### Dynamische DB-Container in der Web-App

Beim Erstellen einer neuen Instanz:

- Option `Docker Container automatisch erstellen/starten` aktivieren
- `Host Port (extern)` individuell setzen (z. B. 3307, 3308, 5433 ...)
- User/Passwort/Datenbank wie gewuenscht angeben

Die API erstellt dann automatisch einen eigenen DB-Container inklusive Daten-Volume.

## Nutzung

1. Im linken Bereich `Neue Instanz anlegen` klicken.
2. Typ waehlen (MariaDB/MySQL/PostgreSQL/MongoDB/InfluxDB/Prometheus) und Verbindungsdaten eintragen.
3. Speichern und mit `Test` pruefen.
4. Im Explorer Tabellen/Collections laden.
5. Ueber den Query Editor Daten lesen und bearbeiten.

## Hinweise zur Sicherheit

- Zugangsdaten werden aktuell in `apps/api/data/instances.json` gespeichert.
- Fuer Produktion sollte ein Secret-Store oder mindestens Verschluesselung eingesetzt werden.
- Der Query Editor fuehrt Schreiboperationen aus. Deshalb API nur in geschuetzten Netzen betreiben.
- Die Compose-Zugangsdaten sind nur fuer lokale Entwicklung gedacht und sollten fuer Produktion ersetzt werden.
