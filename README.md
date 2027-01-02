# Bamind Backend

NestJS microservice monorepo using Bun. `apps/api-gateway`, `apps/identity-service` and `apps/workspace-service` run as separate processes; the gateway calls the services through gRPC. Shared code is in `libs/shared` and contracts are in `proto`. AI Service is not implemented yet.

## Run backend in Docker

Install Docker Desktop and configure `.env` as described below, including the Atlas connection and SMTP credentials. The existing Atlas database remains external; Docker does not create or delete it. Run `make docker-up` to build and start the three containers (`gateway-local`, `identity-local`, and `workspace-local`), `make docker-logs` to follow logs, and `make docker-down` to stop and remove the containers and their network. Only the gateway port is published, on `127.0.0.1:3001` by default; the gRPC ports stay inside the Compose network. Stop any existing host process on the gateway port before starting Docker. Run the frontend separately with `yarn dev`. Fixed container names mean only one copy of this Compose stack can run on the same Docker host at a time.

Compose supplies the internal gRPC addresses and bind addresses; leave the local `.env` settings in place for non-Docker commands. `depends_on` controls startup order, not database readiness; a short period of service unavailability is possible during startup. If `MONGODB_HOST=127.0.0.1` points to MongoDB on your Mac, use `host.docker.internal` instead for Docker Desktop; Atlas hosts work unchanged. Configuration is supplied via `env_file` and excluded from the image build, but container environment variables remain visible to users with Docker access. The shared gRPC secret is not encrypted in transit; this setup is for local development, not production deployment.

## Setup

1. Install Bun and MongoDB. Copy `.env.example` to `.env` and fill in the empty values; never commit `.env`.
2. Set `MONGODB_HOST`, credentials, and connection options. For Atlas set `MONGODB_SRV=true`, leave `MONGODB_PORT` empty, and use the Atlas hostname without a scheme or path. Set `MONGODB_AUTH_SOURCE=admin` if required by your Atlas user; credentials are URL-encoded automatically. For local MongoDB set `MONGODB_SRV=false`, host to `127.0.0.1` and port to `27017`.
3. Set `JWT_ACCESS_SECRET` to a random secret of at least 32 characters.
   Set `INTERNAL_GRPC_SECRET` to a different random secret of at least 32 characters shared by the gateway and services.
4. Set `APP_WEB_URL` to the exact frontend origin. Create a Google OAuth Web application with that authorized JavaScript origin. Set `GOOGLE_CLIENT_ID` on Identity and `NEXT_PUBLIC_GOOGLE_CLIENT_ID` at frontend build time to the same client ID. No client secret is used.
5. Set `AUTH_DB_NAME` and `WORKSPACE_DB_NAME` to distinct databases. The current Identity service owns both user and authentication data in `AUTH_DB_NAME`; `USER_DB_NAME` is reserved and is not used until a separate user service is implemented. There is no shared `MONGODB_DATABASE`: each service selects its own database.
6. Run `make install`, then `make run-all` to build once and run Identity, Workspace, and Gateway together. Press Ctrl+C to stop them. Alternatively, run `make identity`, `make workspace` and `make gateway` in separate terminals. Bun automatically loads `.env`. gRPC binds to localhost by default; do not expose it publicly.

## Auth API

Resend is optional for legacy email verification and password recovery. Set `RESEND_API_KEY` and `EMAIL_FROM` for these features. Google login uses no email delivery. The sparse unique index on `googleSub` leaves existing password profiles unchanged. Ensure the index exists before enabling traffic if automatic index creation is disabled.

Endpoints are under `/api/v1/auth`, accept JSON, and return HTTP 201 on success.

- `POST /register` returns 410 REGISTRATION_DISABLED. Existing password login remains available.
- `POST /google` accepts JSON with a Google ID token in `token`. Requires the configured browser Origin. Returns the same session and HttpOnly cookie as /login. Errors include 401 GOOGLE_LOGIN_FAILED, 409 GOOGLE_EMAIL_IN_USE (use existing credentials), 403 INVALID_ORIGIN and 503 SERVICE_UNAVAILABLE. Profiles are matched by Google subject only.
- `POST /verify-email`: `{ "token": "..." }`. The frontend submits the token from the verification link.
- `POST /login`: `{ "email": "user@example.com", "password": "..." }`. Only verified accounts receive a 15-minute bearer access token.
- Login also sets a 7-day `HttpOnly`, `SameSite=Strict` refresh cookie. `POST /refresh` consumes and rotates it and returns a new access token. Only the most recently logged-in refresh session per account is retained. Set `COOKIE_SECURE=true` when using HTTPS; the browser must send credentials and the frontend origin must match `APP_WEB_URL`.
- `POST /resend-verification`: `{ "email": "user@example.com" }`. Responds generically for eligible and unknown accounts.
- `POST /forgot-password`: `{ "email": "user@example.com" }`. Sends eligible accounts a 30-minute password reset link to `/reset-password?token=...`.
- `POST /reset-password`: `{ "token": "...", "password": "new-password" }`. The token is single-use.
- `POST /logout`: send `Authorization: Bearer <access-token>`. It invalidates all tokens for the account; consumers must validate each token with the Identity gRPC `ValidateAccess` method for revocation to take effect.

Error codes include `EMAIL_ALREADY_REGISTERED`, `EMAIL_DELIVERY_FAILED`, `VERIFICATION_TOKEN_INVALID_OR_EXPIRED`, `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED`, and `SERVICE_UNAVAILABLE`. Invalid requests return HTTP 400. Rate limiting is per gateway process.

Run `make lint`, `make typecheck`, `make test`, `make build`, and `make format-check` for local checks.

## Development-only verified user

Point the configuration at a development database and run `NODE_ENV=development ALLOW_DEV_USER_SEED=true make seed-dev-user`. This creates verified test accounts `admin@gmail.com` / `Admin123` (system admin) and `user@gmail.com` / `User1234` (regular user) without sending email. Existing users are not changed. Workspace Owner/Member roles are assigned per workspace, not by this seed. These public passwords are for isolated development only; never use this seed against production. The environment flags are safeguards, not proof that a database is non-production: verify the target yourself.

## Workspace API

Canvas layout endpoints require a workspace member bearer token. `GET /api/v1/workspaces/:workspaceId/canvas/layout` returns `{ layout, version }`, where `layout` is a JSON string (empty for a new workspace) and version starts at 0. `PUT` accepts `{ layout, expectedVersion }` and returns the updated pair; stale versions return `409 VERSION_CONFLICT`. The layout contains goal position, node metadata, connectors, zones, and free text. Note content and positions remain in the Note API. Embedded file data and AI drafts are not accepted. Layout storage is limited to 80,000 UTF-8 bytes.

`GET /api/v1/workspaces/:workspaceId/canvas/events` is an authenticated server-sent event stream. The gateway checks session validity and workspace membership before subscription and before each notification; clients resync after reconnect. Notifications are emitted after successful writes. The event broker is process-local, so multiple gateway instances require a shared broker for immediate cross-instance delivery; the FE's 30-second reconciliation provides eventual consistency in the meantime.

Attachments use `GET` and `POST /api/v1/workspaces/:workspaceId/notes/:noteId/attachments`, and `DELETE /api/v1/workspaces/:workspaceId/notes/:noteId/attachments/:attachmentId`. The POST body has `name`, `mimeType`, and base64 `data`. A note accepts up to three files of 512,000 bytes each, limited to PNG, JPEG, GIF, WebP, PDF and plain text. All operations require workspace membership. Files are stored in MongoDB and returned as data URLs to authenticated clients.

`POST /api/v1/workspaces/:workspaceId/ai/suggest` accepts `{ "scenario": "next_steps" | "subtasks" | "criteria", "noteId": "optional note ID" }`. It returns validated suggestions, without creating notes or tasks. For Gemini set `AI_PROVIDER=gemini`, `GEMINI_MODEL=gemini-3.5-flash-lite` and `GEMINI_API_KEY` in the gateway environment. Existing installations without AI_PROVIDER use OpenAI with OPENAI_API_KEY and OPENAI_MODEL. No automatic provider fallback. The selected provider receives the goal, selected note and limited related context including titles and unresolved criteria. Review data handling and pricing before enabling. Each request classifies first, then generates drafts if relevant. Limits are 8 requests per tracker and 30 per workspace per minute. Handle OFF_TOPIC (400), AI_RATE_LIMITED (429), AI_UNAVAILABLE and AI_INVALID_RESPONSE (503).

To accept one draft, send authenticated `POST /api/v1/workspaces/:workspaceId/ai/confirm` with `{ suggestionId, x, y, expectedVersion }` using the current layout version. HTTP 200 returns `{ note, canvas: { layout, version } }` with a serialized layout. The gateway keeps up to 1,000 private drafts for up to 15 minutes in memory. Regenerate on 404 AI_DRAFT_NOT_FOUND. Refresh on 409 VERSION_CONFLICT before retrying the same ID. The workspace stores a pending note with the versioned layout until the note is written. Subsequent reads of notes or layout recover interrupted writes. Deploy gateway and workspace service with the same protobuf contract.

### Workspace meetings

Create a dedicated [LiveKit Cloud](https://cloud.livekit.io/) project on Build. Copy its Project URL (wss://...livekit.cloud) into LIVEKIT_URL. Generate an API key in the project's API Keys section and set LIVEKIT_API_KEY and LIVEKIT_API_SECRET from the same pair. Keep these credentials on the server. Restart the gateway or run `make docker-up`. Missing settings disable meetings only. Monitor the project's [usage limits](https://docs.livekit.io/deploy/admin/quotas-and-limits/).

Use bearer authentication under `/api/v1/workspaces/:workspaceId/meeting`. GET /status returns participantCount. POST /join with {} returns url, token and sessionId. Connect immediately with the LiveKit client. POST /heartbeat every 15 seconds and POST /leave with {sessionId} both return 204. Stop local tracks and disconnect on navigation even if leave fails. See [frontend integration](docs/BAM-03-antigravity.md) for errors and lifecycle.

Run exactly one gateway per dedicated project. The gateway reconciles all bamind-<workspaceId> rooms every 15 seconds and removes unknown participants, including after restart. Leases expire after 45 seconds without heartbeat. Cloud access failures may delay removal. Media flows through LiveKit independently of the gateway.

Send `Authorization: Bearer <access-token>` on every request. The gateway validates the token with Identity before calling Workspace; the client must not supply an actor id.

- `POST /api/v1/workspaces`: `{ "name": "Team", "goal": "Our goal", "description": "Optional" }`. The creator becomes owner.
- `GET /api/v1/workspaces`: list at most 100 workspaces of the current member, most recently updated first.
- `GET /api/v1/workspaces/:workspaceId`: get a workspace if the caller is a member.
- `GET /api/v1/workspaces/:workspaceId/members`: list member IDs and roles; caller must be a member. Profile details are not available yet.
- `PUT /api/v1/workspaces/:workspaceId`: replace name, goal, and description; owner only. Returns 404 for non-members and non-owners.
- `POST /api/v1/workspaces/:workspaceId/invitations`: owner creates a single-use token, valid for 30 minutes; a new token revokes the previous one. Response: `{ "token": "...", "expiresAt": "..." }`.
- `DELETE /api/v1/workspaces/:workspaceId/invitations`: owner revokes the current token.
- `POST /api/v1/workspaces/invitations/accept`: authenticated user submits `{ "token": "..." }` to join as Member. Maximum workspace size is ten, including the Owner; invalid, used, expired and full links return `INVITATION_INVALID_OR_EXPIRED`.

## Limitations

This initial slice is not production-ready. Cross-instance rate limiting, audit trail, membership management, notes, tasks, AI, realtime, TLS, health checks, deployment and database integration tests remain to be implemented. gRPC uses a shared credential but traffic is not encrypted: use localhost and add TLS and network isolation before deploying across hosts. Logout and password reset increment `tokenVersion`; this is enforced only when consumers call Identity `ValidateAccess`. Refresh rotation is single-session; concurrent refresh requests can cause one to fail. RBAC policy is defined but not yet fully wired into business endpoints.

### Team and notifications

All routes below use the same bearer token and the `/api/v1/workspaces` prefix.

- `POST /:workspaceId/team` takes `{ "action": "...", "target": "..." }`. Owners use `invite` or `revoke` with an email address, or `remove` with a member ID. The workspace allows up to 20 pending email invitations. They expire in 48 hours. Only owners see active `pendingEmails` in the members response.
- Recipients use `accept` or `decline` with the notice ID. Identity supplies the verified email internally. Acceptance consumes the invitation and adds a member atomically. A successful invitation returns `OK` or `INBOX_ONLY` if email delivery failed. Email uses the existing Resend and web URL settings.
- `GET /notifications/now` reads the inbox. Repeat `GET /notifications/wait` for updates with a 20-second timeout. Each response replaces the previous snapshot. Entries reflect active invitations and the latest versions of up to 50 assigned tasks. Send `read` with a notice ID to mark that version read. Workspace event streams emit `membership` to refresh member lists.
- Invalid input returns `INVALID_TEAM_REQUEST` or `INVALID_EMAIL`. Unavailable or unauthorized actions return `TEAM_ACTION_UNAVAILABLE` without disclosing which condition failed.

### Required work on Canvas

Node metadata optionally includes `parentId` (a node ID or `__goal__`), `milestone`, and `confirmedAi`. A criterion can set `blocker`. Visual connectors do not affect completion. Cycles and missing parents return `INVALID_CANVAS_LAYOUT`. Setting a linked task to `done` returns HTTP 400 `WORK_INCOMPLETE` while any required criterion, blocker, or child work remains open. Empty required leaves need a criterion or a linked task.

Deploy the updated protobuf definitions with Identity and Workspace before the gateway and web client. Existing workspaces need no backfill. Workspace adds an index on `pending.email`.

### Canvas previews and diagnostics

The web client opens `/canvas-preview` directly on the gateway over WSS. Set `APP_WEB_URL` to the exact web origin (no trailing slash). The gateway needs the same `JWT_ACCESS_SECRET` as Identity for per-account workspace throttling. Missing or invalid signatures use the IP budget. Identity still checks access and membership is checked by Workspace.

The first socket frame contains `{token, workspaceId}` with the in-memory access token. Never log frames. After `{ready:true}`, send only `{id,x,y}` for a note drag. Peers receive `{workspaceId,id,x,y}` as transient previews. Invalid joins close with 1008. Membership is rechecked every 30 seconds. Rooms are in memory on one gateway instance. Versioned REST writes and SSE remain authoritative.

For workspace HTTP 503 responses, check WorkspaceGateway warnings for the failing operation (validateAccess or listWorkspaces) and gRPC status or timeout. For EMAIL_DELIVERY_FAILED, check EmailSender warnings for the Resend HTTP status, network error or timeout. Avoid logging email contents or verification links.
