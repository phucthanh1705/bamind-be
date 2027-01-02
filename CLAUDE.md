# Bamind Backend — AI Harness

Backend for Bamind, an AI-powered collaborative workspace. Target stack: NestJS, TypeScript, MongoDB, Socket.IO, and provider-routed AI. `develop` is the integration branch; `main` is production.

Read relevant `.claude/rules/` before editing. Product rules: AI facilitates; people decide. AI-generated content is always a draft until a user explicitly accepts it.

## Branches and tickets

- Before editing for each new task, fetch origin, switch to `develop`, and fast-forward it to `origin/develop`. Preserve local changes and stop if switching or updating would overwrite work or if the branches have diverged.
- Unless the user supplies a ticket, find the highest numeric `BAM-<n>` in local and remote branch names and commit subjects across all refs. Increment it by one and use at least two digits (`BAM-00` → `BAM-01`, `BAM-09` → `BAM-10`).
- Create and switch to a new branch from the updated `develop` using the naming convention below. Continue follow-up work for the same task on its existing branch with the same ticket.

## Workflow

1. Identify the ticket and scope. If requirements or a contract are unclear, write a plan and ask before implementation.
2. Locate the closest existing pattern and read only relevant files.
3. List changed files, HTTP/realtime/event contracts, data/index changes, and verification. Ask for approval before a new dependency, migration, externally consumed contract, auth model change, or work affecting more than eight files.
4. Implement inside-out: domain → application → infrastructure → presentation → wiring → tests.
5. Verify affected formatting, lint, type checking, and tests. Never weaken tests or checks to pass.
6. Report changed files, verification, contracts/migrations/env names, and risks. Commit only after the user requests it or approves the diff.

## Hard rules

- Keep controllers thin: validate input, authorize, call an application use case, return a typed response. Business rules never live in controllers.
- Domain code has no NestJS, MongoDB, Socket.IO, or provider SDK imports. Repositories and providers are interfaces/ports at the domain/application boundary.
- Every workspace-scoped read and mutation derives membership and role from verified authentication context; never trust `workspaceId`, `userId`, owner, or role from a request body alone. Check ownership for every by-id operation.
- Validate input, enforce reasonable limits, return only required fields, and use stable typed error codes. Never log secrets, credentials, invite tokens, model prompts, or private workspace content.
- All persistent state changes are authorized at the backend. Realtime events are authenticated, scoped to a workspace room, persisted before broadcast, and safe to replay/resync after reconnect.
- AI provider keys, quotas, retries, and logs stay server-side. Classify intent and relevance before generation; reject or redirect off-topic requests. Do not let an AI response create notes, tasks, assignments, or workspace changes without an explicit user confirmation endpoint.
- Keep AI provenance (`user`, `ai_draft`, `confirmed`) and source-note links on converted tasks. Validate structured model output before persistence; treat model text as untrusted input.
- No `console.log` in production code, no hard-coded credentials, no `.env*` reads, and no direct database access across module boundaries.
- Use English for code, commits, task records, and user-facing API/i18n keys. Reply in the user's language.
- Branches: `feat|fix|chore|refactor/BAM-<n>-kebab-description`; commits: `type(BAM-<n>): Sentence-case subject`. Do not force-push. Push only when explicitly requested.

## Verification

Use the project's package scripts once they exist; at minimum run formatter check, lint, type check, targeted tests, and a build when module wiring changes. Keep test output scoped. Add tests for each new use case's success, authorization, and failure paths.

## Core files

Require explicit approval before changing auth/session configuration, global guards, database connection/configuration, dependency manifests or lockfiles, CI/CD, Docker/deployment, lint/TypeScript configuration, or environment contracts.
