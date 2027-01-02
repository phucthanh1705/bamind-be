# Antigravity prompt — Bamind Canvas

Implement frontend changes only. Inspect the existing workspace route, Canvas toolbar, API client, auth refresh, draft confirmation flow, design system, responsive patterns, i18n and tests first. Reuse them. Preserve drag, zoom, keyboard shortcuts, SSE and /canvas-preview. Do not change backend code. Meeting endpoints below are implemented in the gateway. Isolate them in a typed adapter and use mocks in tests only. Deliver working UI connected to the real gateway. If the app uses feature flags, enable meeting for local verification and document the flag. Do not introduce a hidden default-off switch.

## API integration

Use the app’s configured gateway origin (local default http://localhost:3001), existing /api/v1 prefix exactly once, Authorization: Bearer <accessToken> and JSON requests. Centralize auth refresh, never replay a join or generation blindly. No backend secrets, provider SDK for Gemini, LiveKit admin SDK or extra token server in the frontend. Install livekit-client using the project package manager if missing. Use HTTPS outside localhost for camera and microphone. Do not change backend, database, authentication or deployment. Implement and test, do not just describe a solution.

Use equivalent types in the existing language and conventions.

```ts
type Scenario = "next_steps" | "subtasks" | "criteria";
type SuggestRequest = { scenario: Scenario; noteId?: string };
type SuggestResponse = { suggestions: Array<{
  id: string; scenario: Scenario; title: string; summary: string;
  suggestedKind: "idea" | "decision" | "next_step" | "question";
  criteria: string[];
}> };
type MeetingStatus = { participantCount: number };
type JoinResponse = { url: string; token: string; sessionId: string };
type SessionRequest = { sessionId: string };
```

Handle HTTP success by status. AI POST normally returns 201. Status and join return 200. Never parse JSON from 204. Read error.code when present and fall back to HTTP status. On 401 use existing refresh flow, on terminal 401 or workspace 403/404 clear private state and end the call. NOTE_NOT_FOUND only invalidates the affected note. A 503 MEETING_UNAVAILABLE must leave Canvas and AI usable. Avoid automatic retry loops.

## Canvas AI

Offer actions “Bước tiếp theo”, “Chia nhỏ công việc”, “Tiêu chí hoàn thành” for the selected note or workspace goal. Use the existing authenticated POST /api/v1/workspaces/:workspaceId/ai/suggest with { scenario: "next_steps" | "subtasks" | "criteria", noteId?: string }. Omit noteId for the goal. Never send raw canvas data, credentials for AI providers or media. Show which note or goal is targeted.

Map the three actions in order to next_steps, subtasks and criteria. Only send saved 24-hex note IDs, never __goal__ or temporary IDs. Explain that goal, note and related context may be sent to Gemini before submission. Do not generate on mount or on every selection. Keep the selected node in view, allow cancel, show a local progress state, and handle AI_RATE_LIMITED with a cooldown. Use a request timeout longer than the gateway’s 30-second model budget. Provide “Sao chép” alongside confirmation.

Render response.suggestions as 1–3 draft cards with id, scenario, title, summary, suggestedKind (idea, decision, next_step, question) and criteria (string array). Use plain text. Show “Bản nháp AI”, “Áp dụng” and “Bỏ qua”. Use the confirmation API below only after an explicit click. Never persist drafts in layout. Cancel pending requests on context change and discard stale results. Prevent double submission. Handle loading, OFF_TOPIC, NOTE_NOT_FOUND, AI_UNAVAILABLE, AI_INVALID_RESPONSE and 429 with localized recovery guidance.

## Confirm a suggestion as a Canvas node

Enable “Áp dụng” on each draft from all three scenarios. Indicate that the action creates a child note. Flush local Canvas writes before confirming. Calculate a free world-space position near the source, within ±1,000,000 on each axis. Serialize confirmations within the workspace. Send authenticated POST /api/v1/workspaces/:workspaceId/ai/confirm with exactly { suggestionId: draft.id, x, y, expectedVersion: currentCanvasVersion }. Use the layout version from GET /canvas/layout (0 for an uninitialized layout), never the note version. Do not send text, parent, role or actor. No separate createNote, connector write, layout PUT or task conversion for this action.

HTTP 200 returns { note: Note, canvas: { layout: string, version: number } }. The note is persisted, with server-assigned id and position. Parse canvas.layout once. The server has added nodeMeta[note.id] with confirmedAi=true, parentId (source note ID or "__goal__"), kind, accent and unchecked criteria, plus a connector. Upsert by note.id and reconcile against SSE notes/layout notifications in any order. Do not overwrite newer or unsaved state. Rebase or resync when necessary. Preserve pan, zoom and meeting, focus the node, remove only the applied card and show “Đã thêm vào Canvas”. Ignore late UI responses after navigation. Never replay side effects from rendering or SSE.

On 409 VERSION_CONFLICT refresh notes and layout, preserve the draft and ask the user to retry with a new position/version. On ambiguous timeout resync before retrying with the same suggestionId. On 404 AI_DRAFT_NOT_FOUND ask to regenerate (drafts live in gateway memory up to 15 minutes, subject to eviction or restart). On 404 NOTE_NOT_FOUND refresh the source. On 400 INVALID_CANVAS_LAYOUT explain Canvas limits, on INVALID_AI_NODE check position, and on 429/503 retain draft for manual retry. Test double clicks, replay, stale layout, deleted source, expired draft, goal and note parents, SSE ordering, workspace switch and meeting continuity.

## Workspace meeting

Place one compact “Vào họp” button with participant count in the workspace header. Keep it accessible while editing Canvas. Use livekit-client for audio/video. No screen sharing, recording or separate meeting page. Scope the call provider to the workspace route keyed by workspaceId. Switching panels within the same workspace keeps the call. Switching workspace or leaving its route ends it.

Use the authenticated API client with base /api/v1/workspaces/:workspaceId/meeting.
- GET /status returns { participantCount }. Refresh on entry, focus and every 30s while visible and outside the call. Failure means unknown count. Never request media on page load.
- On explicit click POST /join with {} once. Use { url, token, sessionId } in memory only. Connect with mic and camera off. Play remote audio once per track and offer “Bật âm thanh” if autoplay is blocked. Ask device permission only on toggle. Allow listen-only participation after denial.
- POST /heartbeat with { sessionId } every 15s while joined. POST /leave with { sessionId } on exit. Both return 204. Stop on terminal auth failure, lost access or expired lease. Handle 409 MEETING_ALREADY_JOINED without displacing the other tab. Show retry for 429/503. Bound reconnection to the same active workspace and lease. Never auto-join after leaving.

Model the lifecycle as idle → joining → connected ↔ reconnecting → leaving → idle with recoverable errors. Keep one Room instance and one heartbeat timer per joined session, independent of panel visibility. Register LiveKit events before connecting. Connect with room.connect(url, token) immediately because the initial token lasts 30 seconds. The lease expires after 45 seconds without renewal. Stop if renewal fails beyond that interval. A 409 MEETING_SESSION_EXPIRED requires a fresh click. Keep heartbeat running during short SDK reconnects. Do not issue another join on SDK reconnect. Use the captured original workspaceId and sessionId for cleanup, including late responses. Never issue leave for a different session.

Subscribe to participant, track, mute, active speaker, reconnect and disconnect events. Include already connected participants and local participant exactly once in the in-call count. Keep remote audio mounted while minimized, mute local video playback, detach on unsubscribe. Use SDK microphone/camera toggles, disable controls while permission requests are pending and avoid capture after a late permission grant. No screen-share or data-channel publishing. Avoid exposing tokens in telemetry, Redux persistence or error reports.

Participant identity is an opaque session UUID. Parse metadata defensively for userId and resolve names and avatars from authorized workspace members. Use a neutral fallback for missing profiles. Show a collapsible participant panel with names, avatars, video tiles, speaking indicator, mute state, mic, camera and red “Rời họp”. On mobile use a bottom sheet. Closing the panel keeps the call and a visible call indicator. Leaving the call keeps Canvas open. Provide keyboard navigation, accessible labels, focus management and localized connecting, reconnecting, denied-device and disconnected states.

Implement one idempotent cleanup on Leave, route exit, workspace switch, logout, access loss, pagehide and failed join. Immediately invalidate callbacks, stop all local tracks including previews, detach media, disconnect room, clear listeners/timers and discard credentials. Send best-effort authenticated leave without delaying local cleanup. Handle late join responses and pending permission prompts after exit by releasing their sessions/tracks. Do not disconnect merely on visibilitychange. Never put tokens in URLs, logs or browser storage.

Add tests for stale AI results, explicit acceptance, double click, permission denial, two tabs, delayed join during A→B navigation, network loss and cleanup. Verify with two users in A and a third in B. B must receive no A media. After switching A→B the device indicators must turn off and rejoining must require a click. Report files changed, tests run and any backend contract gaps.
