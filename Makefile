SHELL := /bin/bash
COMPOSE_DEV := docker compose -f docker-compose-dev.yml

HOST_IP ?= $(shell ip -o -4 addr show scope global 2>/dev/null | awk '$$2 !~ /^(docker|br-|veth|lo)/ {split($$4, a, "/"); if (a[1] !~ /^127\./ && a[1] !~ /^169\.254\./ && a[1] !~ /^192\.168\.65\./) {print a[1]; exit}}')
export DB_MANAGER_HOST_IP := $(if $(HOST_IP),$(HOST_IP),127.0.0.1)

.PHONY: help up up-api up-web down restart build logs ps pull \
	demo-data clean clean-volumes clean-images clean-prune clean-db-containers clean-all

help:
	@echo "DB-Manager Make Targets"
	@echo "-----------------------"
	@echo "make up             - Startet API + Web lokal (docker-compose-dev.yml, mit Build)"
	@echo "make up-api         - Startet nur API lokal (docker-compose-dev.yml, mit Build)"
	@echo "make up-web         - Startet Web + API lokal (docker-compose-dev.yml, mit Build)"
	@echo "make down           - Stoppt den Stack"
	@echo "make restart        - Neustart von API + Web"
	@echo "make build          - Baut Docker-Images"
	@echo "make logs           - Zeigt Docker-Logs (follow)"
	@echo "make ps             - Zeigt laufende Docker-Services"
	@echo "make pull           - Pullt Basis-Images"
	@echo "make demo-data      - Erstellt Demo-Instanzen und Beispiel-Daten"
	@echo "make clean          - Entfernt gestoppte Projekt-Container + Orphans"
	@echo "make clean-volumes  - Stoppt Stack und entfernt Volumes"
	@echo "make clean-images   - Entfernt Projekt-Images"
	@echo "make clean-db-containers - Entfernt dynamische DB-Container (dbm-*)"
	@echo "make clean-prune    - Docker System Prune (nicht benutzte Ressourcen)"
	@echo "make clean-all      - Umfassende Bereinigung (Volumes, Images, Prune)"

up:
	$(COMPOSE_DEV) up -d --build

up-api:
	$(COMPOSE_DEV) up -d --build api

up-web:
	$(COMPOSE_DEV) up -d --build web api

down:
	$(COMPOSE_DEV) down

restart:
	$(COMPOSE_DEV) down
	$(COMPOSE_DEV) up -d --build

build:
	$(COMPOSE_DEV) build

logs:
	$(COMPOSE_DEV) logs -f

ps:
	$(COMPOSE_DEV) ps

pull:
	$(COMPOSE_DEV) pull

demo-data:
	node scripts/seed-demo-data.mjs

clean:
	$(MAKE) clean-db-containers
	$(COMPOSE_DEV) down --remove-orphans

clean-volumes:
	$(MAKE) clean-db-containers
	$(COMPOSE_DEV) down -v --remove-orphans

clean-images:
	$(MAKE) clean-db-containers
	$(COMPOSE_DEV) down --rmi local --remove-orphans

clean-db-containers:
	@ids="$$(docker ps -aq --filter name=^dbm-)"; \
	if [[ -n "$$ids" ]]; then \
		echo "Entferne dynamische DB-Container: $$ids"; \
		docker rm -f $$ids; \
	else \
		echo "Keine dynamischen DB-Container gefunden"; \
	fi

clean-prune:
	docker system prune -f

clean-all:
	$(MAKE) clean-db-containers
	$(COMPOSE_DEV) down -v --rmi local --remove-orphans
	@docker network rm dbmanager-net >/dev/null 2>&1 || true
	docker system prune -f
