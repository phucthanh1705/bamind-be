.PHONY: install run-all gateway identity workspace admin-bootstrap seed-dev-user build lint typecheck test format-check docker-build docker-up docker-down docker-logs
install:
	bun install --frozen-lockfile
run-all: build
	bun scripts/run-services.mjs
docker-build:
	docker compose build
docker-up:
	docker compose up -d --build
docker-down:
	docker compose down
docker-logs:
	docker compose logs -f
gateway:
	bun run dev:gateway
identity:
	bun run dev:identity
workspace:
	bun run dev:workspace
admin-bootstrap:
	bun run admin:bootstrap
seed-dev-user:
	bun run seed:dev-user
build:
	bun run build
lint:
	bun run lint
typecheck:
	bun run typecheck
test:
	bun run test
format-check:
	bun run format:check
