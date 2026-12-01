# Decision: pi agent runtime with read-only tools and streamed replies

Status: implemented - supersedes the "direct DeepSeek JSON client" choice in [2026-10-18-scheduling-mvp.md](2026-10-18-scheduling-mvp.md); its authority boundary stands unchanged.

## Problem

The MVP sent one JSON-mode DeepSeek request per message and returned the whole snapshot when it finished. The panel showed nothing for several seconds, the model could not look anything up before answering, and the scaffolded pi runtime was installed but unused. The earlier record rejected pi because `pi-coding-agent` is a coding agent with bash/edit/write tools, which would break the review boundary. That reasoning applies to the coding agent, not to pi's lower layers.

## Decision

The chat path runs a `pi-agent-core` agent over `pi-ai`'s DeepSeek provider (`src/server/agent.server.ts`). The agent has exactly three tools:

- `find_free_time` and `read_preferences` are read-only views computed by deterministic domain code.
- `submit_interpretation` hands the same typed interpretation the MVP used to `SchedulingService`. The service validates it with the existing Zod schema, plans and checks it deterministically, and at most drafts a pending proposal. The runtime blocks a second submission in the same request.

The model never chooses slots, never receives a write tool, and the approval transaction is untouched. After the outcome comes back as a tool result, the model writes a short reply grounded in it. If that final turn fails, the stored message falls back to the deterministic text. If the agent never submits, the request fails closed with no proposal.

The server function `streamRequest` is an async generator. It streams `ChatEvent`s: the accepted user message, reply text deltas, tool step updates, and finally the snapshot. Tool steps are persisted on the assistant message so reloads show what the agent read.

The panel uses copied AI Elements components (Conversation, Message, Tool, Shimmer and Suggestions) with Streamdown for Markdown. Streamdown is lazy-loaded so the calendar renders first. The `ai` package is a dev dependency because these components only import its types.

## Alternatives considered

- **Keep the single JSON call and stream its partial JSON.** This would stream text, but the model still could not inspect free time before interpreting, and the scaffolded runtime would stay dead weight.
- **Vercel AI SDK on the server.** It fits AI Elements' types, but it duplicates the pi stack the project already scaffolded and owns. pi also ships a faux provider that the agent tests use.
- **Give the agent create/move/delete tools gated by `beforeToolCall`.** This was rejected because it moves write authority into the model loop. Drafting through one validated submission keeps the existing boundary and tests meaningful.
- **AI Elements `PromptInput`.** It calls `form.reset()` on submit, which fights the controlled draft that preserves text typed during a pending response. It also brings attachment UI the product does not support. The panel builds the same look from the `InputGroup` primitives instead.
