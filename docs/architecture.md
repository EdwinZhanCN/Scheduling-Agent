# Architecture

## Boundaries and ownership

| Path                            | Responsibility                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/components/`               | Calendar, conversation, review cards, task and preference forms                           |
| `src/components/ai-elements/`   | Copied AI Elements chat components (owned source, localized through i18n)                 |
| `src/server/functions.ts`       | Validated TanStack Start server functions; the only browser entry to application services |
| `src/server/service.server.ts`  | Request lifecycle, clarification context, submission handling and proposal creation       |
| `src/server/agent.server.ts`    | pi agent runtime: DeepSeek model, read-only tools, one drafting tool, streamed events     |
| `src/server/provider.server.ts` | Environment configuration, single-call JSON interpreter contract and task analysis        |
| `src/server/store.server.ts`    | SQLite migration, persisted state and atomic approval/rejection                           |
| `src/domain/contracts.ts`       | Shared runtime schemas and serializable domain types                                      |
| `src/domain/planner.ts`         | Request grounding guards, deterministic time search, free windows and hard checks         |
| `src/domain/retrieval.ts`       | Temporal eligibility and lexical ranking of preference records                            |
| `src/domain/time.ts`            | Timezone-aware instant/wall-time conversion with Temporal                                 |
| `src/domain/ics.ts`             | Deterministic iCalendar reader for one-time `.ics` imports                                |

Browser code imports server function stubs, never the provider, database or agent runtime. TanStack Start removes the handlers from the client bundle. Server functions validate inputs with Zod and use the framework's same-origin protection. The default server is loopback-only; public hosting/multi-user authentication is outside this version.

## Request to calendar write

1. Persist the user request and its server-established conversation turn boundaries. Include previous clarification turns only when requested. Independently cross-check explicit constraints per turn: the latest provided field replaces its old value, while omitted fields retain their previous bounds. Do not derive trusted turn boundaries by splitting user-written delimiters. Older messages without turn arrays remain readable as one original context.
2. A `pi-agent-core` agent on DeepSeek may call read-only `find_free_time` and `read_preferences`, then must call `submit_interpretation` once with a typed intent, event identity and request constraints. Submission is handed to deterministic service code; a second submission is blocked, and a run that never submits fails closed. The agent has no write tool and does not select an end time. After the outcome returns as a tool result, it writes a short reply grounded in that result. Model/network errors become visible messages with no calendar mutation.
3. Verify quoted constraint spans and independently cross-check supported explicit numeric constraints. Missing or contradictory details require clarification.
4. Filter preferences by owner, status, effective/expiry date, supersession and target weekday, then rank lexically. Every applicable hard unavailable period is enforced, even if its lexical score is zero. Soft windows rank already-feasible slots. Conflicting soft windows require clarification when the request asks to use those preferences.
5. Search in five-minute increments from the allowed lower bound (preserving an explicitly requested minute). Check working days/window, overlap, duration, earliest start, latest finish, exact start and current time. Reject ambiguous/nonexistent DST wall times.
6. Save a pending proposal with its constraints, evidence, target event version and settings/preference revision. The calendar can display a draft without creating an event.
7. Approval accepts only a stored proposal ID, not client-supplied event fields. In an immediate SQLite transaction, re-read the target event and context, repeat hard checks and commit once. Competing proposals, changed events, changed rules or elapsed times invalidate the old proposal. Rejection updates only proposal status.

For preference questions, the server returns current applicable and excluded records directly. It does not ask the model to invent a preference answer. Task metadata uses controlled activity tags, grounded project/context labels, exact evidence quotes for work stages, and a deterministic complexity rubric: one known stage is low, two medium, three distinct stages or an explicit unresolved external dependency high; missing/unverifiable scope is unknown. Already supplied materials do not count as unresolved dependencies.

## Calendar file import

Importing an `.ics` file is a user action, not an agent tool, and it follows the same review-before-write rule. `previewIcs` parses the uploaded text and returns the events with duplicate and overlap flags. It writes nothing. `importIcs` receives the same text and the IDs the user kept selected. Each selection ID is signed by the server and binds the exact file, calendar timezone and occurrence shown in the preview. The import parses the file again, accepts only matching selections and writes the server-derived events in one immediate transaction. The browser never supplies event fields. A changed file, changed timezone or restarted server requires a fresh preview. Stored occurrence IDs remain stable for duplicate detection.

The parser handles timed events with UTC, IANA `TZID` or floating times (floating times use the calendar timezone). It accepts `DTEND` or `DURATION`, `DAILY`/`WEEKLY` rules with `INTERVAL`, `COUNT`, `UNTIL` and plain `BYDAY`, `EXDATE`, `RECURRENCE-ID` overrides and `STATUS:CANCELLED`. It reports all-day events, other recurrence rules, `RDATE`, unknown (for example Windows) timezone names and invalid times as skipped. It does not guess them. Open-ended rules stop one year after the import, and one import is capped at 2000 events. Event IDs come from the UID and occurrence start, so importing the same file again marks those events as duplicates. Imported events are confirmed facts, so overlaps are flagged but not blocked. Pending proposals still re-check overlaps when approved. This is a one-time import: there is no subscription or sync.

## Streaming

`streamRequest` is a TanStack Start server function implemented as an async generator. It yields `ChatEvent`s: `accepted` (the persisted user message), `text` deltas of the reply, `step` updates for each tool call (`input-streaming` → `input-available` → `output-available`/`output-error`), then `done` with the full snapshot or `failed` with an error code. The browser renders these as a live turn and replaces it with the snapshot when `done` arrives. Tool steps are stored on the assistant message, and the stored text is the agent's reply. If the reply turn produced no text, it falls back to the deterministic summary or clarification. Preference answers include the model's reply, but the listed records come from deterministic retrieval.

## Persistence

`better-sqlite3` owns the schema-version-1 migration and all writes. Tables store validated domain records as JSON, indexed by immutable IDs; messages have an increasing sequence. Settings include a revision incremented whenever availability or preferences change. WAL mode, a busy timeout and immediate approval transactions protect against competing writes. A separate server-only connection is opened lazily.

Instants are stored in UTC with an explicit calendar timezone. FullCalendar receives wall times projected into that named zone, so the displayed schedule does not depend on the browser's system timezone. A future timezone change invalidates pending proposals. Existing confirmed instants remain unchanged.

Drizzle remains installed from the scaffold but is not the runtime data-access path; the unused `pi-coding-agent` scaffold dependency was removed. The chat path uses `pi-agent-core`/`pi-ai` with only the three tools above; adding autonomous write tools would violate the review boundary. Task analysis still uses a direct JSON-mode request. `createInterpreter`/`interpret` keep the single-call interpretation contract that `scripts/csci4150-readiness.ts` uses to compare hosted, rule-based and local interpreters through `interpreterRunner`; the chat path does not call it. The agent prompt repeats the same interpretation rules, so change both together. See [the pi agent decision](../.agents/decisions/2026-12-01-pi-agent-streaming.md).

## Verification

`pnpm verify` covers formatting, lint, types, deterministic tests and production compilation. Domain tests include the archived S08 failure and a new 30-case duration/deadline grid. Store/service tests cover write authorization, stale approvals, idempotency, persistence and provider failures. They drive the service with `interpreterRunner`, which submits a fixed interpretation without a model. Agent tests use pi-ai's faux provider to script tool calls: read then submit, a blocked second submission, a corrected invalid submission, a run that never submits, provider failure and a failed reply turn. `scripts/live-acceptance.ts` and `e2e/workspace.spec.ts` exercise real DeepSeek calls separately; their outputs are local artifacts. See `docs/validation.md` for actual results and limits.
