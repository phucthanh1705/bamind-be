---
paths:
  - "**/*.spec.ts"
  - "**/*.test.ts"
  - "test/**"
---

# Backend testing

- Unit-test domain and use-case behavior at port boundaries; integration-test persistence, indexes, authorization, and realtime delivery when introduced.
- Cover success, validation, non-member/insufficient-role, not-found, and AI off-topic/invalid-structured-output cases.
- Assert observable behavior and persisted/event results, not only mock call counts.
- Never delete, skip, or weaken a test to make a suite pass. Report blockers with the failing command.
