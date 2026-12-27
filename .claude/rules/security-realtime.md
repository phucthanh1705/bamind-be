---
paths:
  - "src/**"
  - "apps/**/src/**"
---

# Security, collaboration, and realtime

- Authentication and workspace membership are mandatory for non-public routes and socket connections. Invite acceptance validates expiry, revocation, and intended permissions.
- Owner-only actions (workspace settings, invitations, role changes, deletion) are checked server-side. Member permissions are allowlisted and fail closed.
- Use short-lived, single-use invite tokens where applicable; store only safe token representations and never expose them in logs.
- Persist first, then emit a versioned workspace event. Clients may reconnect, deduplicate events, and resync from persisted state.
- Updates include a version or `updatedAt` conflict signal. On conflict, return enough data for a client refresh; never silently overwrite unrelated edits.
- Rate-limit authentication, invitations, and AI endpoints. Validate payload size, strings, arrays, MIME types, and pagination bounds.
