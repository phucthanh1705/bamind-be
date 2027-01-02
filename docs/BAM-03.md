# BAM-03 — Canvas suggestions and workspace calls

Approved design. Gateway implementation uses one instance. Live verification requires configured credentials.

## 1. Gemini in API Gateway

Keep POST /api/v1/workspaces/:workspaceId/ai/suggest and its response unchanged. Extract the existing OpenAI implementation behind a provider port. Add a Gemini REST adapter using fetch. Proposed gateway settings (placeholders only):

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

Default to OpenAI when AI_PROVIDER is absent for existing installations. Fail closed on unknown provider or missing settings. Never silently send content to a second provider. Keep credentials in backend secrets only. Document provider data sharing before rollout.

Reuse authorized goal, selected note, predecessor titles, children and unresolved criteria. Bound each field separately so blockers survive truncation. Classify relevance before generating. Match the language of the note or goal. For next_steps prioritize blockers, for subtasks avoid existing children, for criteria produce verifiable outcomes. Validate structured JSON and reject empty or duplicate drafts. Keep drafts transient until explicit confirmation. Apply per-user/workspace limits, a total timeout and bounded retry for transient failures. Record model, latency, token usage and error category only.

## 2. Workspace meeting

Use the existing gateway for authorization and LiveKit as the media server. No new Nest service, Mongo collection, index or migration. Propose managed LiveKit for MVP subject to cost and data handling approval. Only meeting participants send media there. No recording, transcription, screen sharing or AI access to calls.

Use livekit-server-sdk in gateway and LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET. Use verified identity and workspace membership for every request. Derive room from immutable workspace ID. Scope grants to join that room and publish microphone/camera or subscribe only. No admin grants. Limit joins. Never log tokens. Use one active session per account per workspace and serialize competing joins. Reject duplicate joins with 409 MEETING_ALREADY_JOINED.

Implemented routes under /api/v1/workspaces/:workspaceId/meeting with bearer auth:

- GET /status → 200 { participantCount: number }. Count connected participants via media server. No join side effects.
- POST /join with empty body → 200 { url: string, token: string, sessionId: string }. Short-lived join token. Cache-Control no-store.
- POST /heartbeat with { sessionId } → 204. Every 15s while joined. Renew only a live lease belonging to the authenticated user in this workspace.
- POST /leave with { sessionId } → 204 idempotently. Remove only that session via media server. Stale leave must never kick a newer session.
- Errors include 401, 403/404, 409 MEETING_SESSION_EXPIRED for stale heartbeats, 429 and 503 MEETING_UNAVAILABLE.

For one gateway instance maintain leases in memory with unique participant identities per session. Recheck access every 15s and remove on revocation or after 45s without heartbeat. Reconcile orphan participants after restart and retry failed removals. Check actual participant sessions against leases, including reconnects and reused tokens. Token expiry alone cannot enforce disconnect. Require shared coordination before horizontal scaling. Browser navigation requires client cooperation. Test background tab throttling and tune timeout before release.

## Delivery and verification

1. Gateway ai-suggestions.ts, new provider adapters and tests, README and gateway environment/deployment wiring. Test missing config, existing OpenAI behavior, unauthorized access, invalid note, off-topic, malformed JSON, timeout, quota and all scenarios. Smoke test with synthetic content after key setup.
2. Gateway main.ts, new meeting use cases, DTOs, LiveKit adapter and tests, package.json, bun.lock, deployment settings and README. Verify two browsers, different rooms, simultaneous joins, revocation, stale leave, restart, provider outage and network loss. Measure media shutdown on navigation and server eviction after timeout.
3. Run formatting, lint, type check, targeted tests and build. Roll out independently. Disable meeting entry and drain sessions on rollback. Switch AI providers only with explicit operator approval.
