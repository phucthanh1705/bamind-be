---
paths:
  - "src/**"
  - "apps/**/src/**"
---

# Backend architecture

- Organize modules by feature: `auth`, `users`, `workspaces`, `members`, `invitations`, `notes`, `tasks`, `realtime`, `ai`, and optional `activity`.
- Within a feature, separate domain entities and ports, application use cases, infrastructure adapters, and presentation controllers/DTOs. Dependencies point inward.
- Repository adapters map persistence documents to domain/application types; do not expose Mongo/Mongoose documents outside infrastructure.
- Use one use case per command/query. Keep controllers, gateways, schedulers, and provider adapters thin.
- New externally visible behavior needs a typed DTO, documented error codes, and a test. Keep API changes additive unless explicitly approved.
