# DB-Manager

DB-Manager is a web application to manage multiple database instances on one server.

Supported database types:

- MariaDB
- MySQL
- PostgreSQL
- MongoDB
- InfluxDB
- Prometheus

Main features:

- Create, edit, and delete instances
- Test instance connections
- Browse tables and collections
- Run queries directly from the UI (similar to phpMyAdmin style workflows)
- View server and database metrics

## Project Structure

- `apps/api`: Express API for instance management, explorer, and metrics
- `apps/web`: React frontend

## Requirements

- Docker
- Docker Compose

No local Node.js installation is required for setup or runtime.

## Installation and Run (Docker Compose Only)

### Option A: Production-like (prebuilt images)

Uses `docker-compose.yml` and pulls prebuilt images from GHCR.

Start:

```bash
docker compose up -d
```

Status:

```bash
docker compose ps
```

Stop:

```bash
docker compose down
```

Full reset (including volumes):

```bash
docker compose down -v
```

Services:

- Web UI: `http://localhost:8000`
- API: `http://localhost:4000`

### Option B: Development (local image build)

Uses `docker-compose-dev.yml` and builds images locally.

Start:

```bash
docker compose -f docker-compose-dev.yml up -d --build
```

Status:

```bash
docker compose -f docker-compose-dev.yml ps
```

Stop:

```bash
docker compose -f docker-compose-dev.yml down
```

Full reset (including volumes):

```bash
docker compose -f docker-compose-dev.yml down -v
```

## Makefile Shortcuts (Dev Compose)

All Make targets use `docker-compose-dev.yml`.

Common commands:

```bash
make up
make down
make logs
make clean-volumes
make demo-data
```

List all targets:

```bash
make help
```

## Demo Data

Create demo instances (if missing) and seed test data:

```bash
make demo-data
```

Created demo instances:

- `demo-mariadb` (tables `customers`, `orders`)
- `demo-mysql` (tables `customers`, `orders`)
- `demo-postgres` (tables `customers`, `orders`)
- `demo-mongo` (collections `customers`, `orders`)
- `demo-influx` (bucket `demo-bucket`, measurements `customers`, `orders`)
- `demo-prometheus` (built-in metrics such as `up`, `prometheus_build_info`)

## Dynamic Managed DB Containers

When creating a new instance in the UI:

- Enable automatic Docker container creation/start
- Set a unique external host port (for example `3307`, `3308`, `5433`)
- Provide user/password/database values as needed

The API then creates and manages a dedicated DB container with its own data volume.

## Security Notes

- Instance credentials are currently stored in `apps/api/data/instances.json`.
- For production, use a secret store or at least encrypted credential storage.
- The query editor supports write operations; run the API only in trusted networks.
