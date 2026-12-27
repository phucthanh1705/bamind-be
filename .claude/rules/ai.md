---
paths:
  - "src/**/ai/**"
  - "apps/**/ai/**"
  - "**/*ai*.ts"
---

# AI guardrails

- Supported intents: goal clarification, idea generation/development/organization, task breakdown/creation/assignment, progress review, and workspace Q&A. Anything else is `OFF_TOPIC` unless the user explains its relevance to the workspace goal.
- Build context from the workspace goal plus only relevant, authorized notes, tasks, and recent activity. Minimize context, enforce token limits, and exclude secrets and unrelated workspaces.
- Return structured draft objects with intent, rationale, confidence/uncertainty where useful, provenance, and suggested actions. Validate against a server schema.
- AI may suggest but never silently decide, assign people, change data, publish messages, or call external systems. Acceptance is a separate authorized mutation.
- Track provider/model, latency, token usage, and safe error category. Do not log prompts, completions, or user content by default.
- Apply quotas, timeout, retry with bounded backoff, and provider fallback only when it preserves the request's privacy and output contract.
