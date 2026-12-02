import { createPiRunner } from '../src/server/agent.server'
import type { AgentRunner } from '../src/server/agent.server'
import type { AgentStep, Snapshot } from '../src/domain/contracts'

export type AgentRecord = {
  request: string
  state: Snapshot
  now: string
  /** Every interpretation the agent submitted, including rejected attempts. */
  submissions: unknown[]
  steps?: AgentStep[]
  reply?: string
  error?: string
  latencyMs: number
}

/** Wraps the production pi agent so acceptance runs keep a full, replayable record of each call. */
export function recordingRunner(
  onRecord: (record: AgentRecord) => void,
  inner: AgentRunner = createPiRunner(),
): AgentRunner {
  return async (run) => {
    const started = Date.now()
    const submissions: unknown[] = []
    const progress = new Map<string, AgentStep>()
    const reply: string[] = []
    const base = { request: run.request, state: run.state, now: run.now }
    try {
      const result = await inner({
        ...run,
        emit: (event) => {
          if (event.type === 'step') progress.set(event.step.id, event.step)
          if (event.type === 'text') reply.push(event.delta)
          run.emit(event)
        },
        submit: (raw) => {
          submissions.push(raw)
          return run.submit(raw)
        },
      })
      onRecord({
        ...base,
        submissions,
        steps: result.steps,
        reply: result.reply,
        latencyMs: Date.now() - started,
      })
      return result
    } catch (error) {
      onRecord({
        ...base,
        submissions,
        steps: [...progress.values()],
        reply: reply.join(''),
        error: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - started,
      })
      throw error
    }
  }
}
