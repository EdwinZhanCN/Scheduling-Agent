import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import {
  DomainError,
  interpretationSchema,
  metadataSchema,
  taskInputSchema,
} from '../domain/contracts'
import type {
  ChatEvent,
  Event,
  JsonObject,
  Message,
  Metadata,
  Result,
  Snapshot,
  Task,
} from '../domain/contracts'
import { parseIcs } from '../domain/ics'
import type { IcsEvent, IcsPreview } from '../domain/ics'
import { complexity, plan } from '../domain/planner'
import { retrievePreferences } from '../domain/retrieval'
import { localDate, localTime, overlaps } from '../domain/time'
import { createPiRunner } from './agent.server'
import type { AgentRunner } from './agent.server'
import { analyzeTask, modelConfigured } from './provider.server'
import { getStore } from './store.server'
import type { Store } from './store.server'

const calendarPreviewKey = randomBytes(32)

function selectCalendarOccurrence(content: string, timezone: string) {
  const fileDigest = createHash('sha256').update(content).digest('hex')
  return ({ id, title, start, end }: IcsEvent) =>
    createHmac('sha256', calendarPreviewKey)
      .update(JSON.stringify([fileDigest, timezone, id, title, start, end]))
      .digest('hex')
}

export async function safe<T>(
  operation: () => T | Promise<T>,
): Promise<Result<T>> {
  try {
    return { ok: true, value: await operation() }
  } catch (error) {
    return {
      ok: false,
      code:
        error instanceof DomainError
          ? error.code
          : error instanceof ZodError
            ? 'invalid_input'
            : 'unexpected_error',
    }
  }
}

export class SchedulingService {
  private busy = false
  constructor(
    readonly store: Store,
    private runner: AgentRunner = createPiRunner(),
    private now = () => new Date().toISOString(),
  ) {}
  snapshot(): Snapshot {
    return this.store.snapshot(modelConfigured())
  }
  async chat(
    text: string,
    taskId: string | null = null,
    continueContext = true,
    emit: (event: ChatEvent) => void = () => {},
  ) {
    if (this.busy) throw new DomainError('request_in_progress')
    this.busy = true
    const now = this.now()
    try {
      const state = this.snapshot()
      const task = taskId ? state.tasks.find((t) => t.id === taskId) : null
      if (taskId && !task) throw new DomainError('missing_task')
      const previous = state.messages.at(-1)
      const followup =
        continueContext && previous?.kind === 'clarify'
          ? previous.requestContext
          : ''
      const currentTurn =
        text +
        (task ? `\nSelected task: ${task.title}\n${task.description}` : '')
      const requestTurns = [
        ...(followup ? (previous?.requestTurns ?? [followup]) : []),
        currentTurn,
      ]
      const request = requestTurns.join('\nFollow-up: ')
      if (request.length > 18000) throw new DomainError('conversation_too_long')
      const userMessage: Message = {
        id: randomUUID(),
        role: 'user',
        text,
        kind: 'request',
        proposalId: null,
        codes: [],
        requestContext: request,
        requestTurns,
        createdAt: now,
      }
      this.store.addMessage(userMessage)
      emit({ type: 'accepted', message: userMessage })
      const reply = (
        fields: Pick<Message, 'kind' | 'codes' | 'text'> &
          Partial<Pick<Message, 'proposalId' | 'evidence'>>,
      ): Message => ({
        id: randomUUID(),
        role: 'assistant',
        proposalId: null,
        requestContext: request,
        createdAt: this.now(),
        ...fields,
      })
      let output: Message | null = null
      const local = (value: string) =>
        `${localDate(value, state.settings.timezone)} ${localTime(value, state.settings.timezone)}`
      // The only path from model output to persisted state: validate, plan deterministically, draft.
      const submit = (raw: unknown): JsonObject => {
        if (output) throw new DomainError('already_submitted')
        const input = interpretationSchema.parse(raw)
        if (input.intent === 'preference') {
          const evidence = retrievePreferences(
            state.preferences,
            input.date || localDate(now, state.settings.timezone),
            request,
            Boolean(input.date),
          )
          const code = evidence.supporting.length
            ? 'current_preferences'
            : 'no_preferences'
          output = reply({
            text: '',
            kind: 'summary',
            codes: [code],
            evidence: {
              supporting: evidence.supporting,
              excluded: evidence.excluded,
            },
          })
          return JSON.parse(
            JSON.stringify({ result: code, ...output.evidence }),
          ) as JsonObject
        }
        if (input.intent === 'summarize') {
          const grade = complexity(input.metadata, request)
          output = reply({
            text: input.metadata.summary,
            kind: 'summary',
            codes: [
              `complexity_${grade}`,
              ...input.metadata.tags.map((t) => `tag_${t}`),
            ],
          })
          return {
            result: 'summary',
            complexity: grade,
            tags: input.metadata.tags,
          }
        }
        if (input.intent === 'clarify') {
          output = reply({
            text: input.clarification || '',
            kind: 'clarify',
            codes: ['needs_details'],
          })
          return {
            result: 'clarification_needed',
            question: input.clarification,
          }
        }
        // Read fresh calendar data after the network call; model latency must not hide concurrent edits.
        const fresh = this.snapshot()
        if (fresh.settingsRevision !== state.settingsRevision)
          throw new DomainError('context_changed')
        const result = plan(
          input,
          request,
          { ...fresh, now: this.now() },
          requestTurns,
        )
        if (!result.ok) {
          output = reply({ text: '', kind: 'clarify', codes: result.codes })
          return { result: 'no_proposal', codes: result.codes }
        }
        const id = randomUUID()
        this.store.addProposal({
          ...result.draft,
          before:
            fresh.events.find((event) => event.id === result.draft.eventId) ||
            null,
          id,
          status: 'pending',
          taskId,
          request,
          explanation: input.metadata.summary,
          settingsRevision: fresh.settingsRevision,
          createdAt: this.now(),
          resolvedAt: null,
          issues: [],
        })
        output = reply({
          text: input.metadata.summary,
          kind: 'proposal',
          codes: [],
          proposalId: id,
        })
        return {
          result: 'pending_proposal_awaiting_user_approval',
          operation: result.draft.operation,
          title: result.draft.title,
          start: local(result.draft.start),
          end: local(result.draft.end),
          timezone: result.draft.timezone,
        }
      }
      let final: Message
      try {
        const run = await this.runner({
          request,
          state,
          now,
          submit,
          emit: (event) => emit(event),
        })
        const decided = output as Message | null
        if (!decided) throw new DomainError('invalid_model_output')
        final = {
          ...decided,
          text: run.reply || decided.text,
          ...(run.steps.length ? { steps: run.steps } : {}),
        }
      } catch (error) {
        final = reply({
          text: '',
          kind: 'error',
          codes: [
            error instanceof DomainError ? error.code : 'invalid_model_output',
          ],
        })
      }
      this.store.addMessage({ ...final, requestTurns })
      return this.snapshot()
    } finally {
      this.busy = false
    }
  }
  /** Parses an uploaded calendar file for review. Nothing is written. */
  previewIcs(content: string): IcsPreview {
    const state = this.store.snapshot()
    const parsed = parseIcs(content, state.settings.timezone, this.now())
    const selectionId = selectCalendarOccurrence(
      content,
      state.settings.timezone,
    )
    const saved = new Set(state.events.map((event) => event.id))
    return {
      items: parsed.events.map((item) => ({
        ...item,
        selectionId: selectionId(item),
        duplicate: saved.has(item.id),
        conflicts: saved.has(item.id)
          ? 0
          : state.events.filter((event) => overlaps(event, item)).length,
      })),
      skipped: parsed.skipped,
    }
  }
  /**
   * Commits the events the user approved in the preview. The file is parsed
   * again here and every selection must match the reviewed file and occurrence.
   */
  importIcs(content: string, ids: string[]) {
    const state = this.store.snapshot()
    const chosen = new Set(ids)
    const selectionId = selectCalendarOccurrence(
      content,
      state.settings.timezone,
    )
    const events: Event[] = parseIcs(
      content,
      state.settings.timezone,
      this.now(),
    )
      .events.filter((item) => chosen.has(selectionId(item)))
      .map((item) => ({
        ...item,
        timezone: state.settings.timezone,
        taskId: null,
        version: 1,
      }))
    if (events.length !== chosen.size) throw new DomainError('ics_changed')
    this.store.importEvents(events)
    return this.snapshot()
  }
  async createTask(
    raw: { title: string; description: string },
    analyzer: (
      title: string,
      description: string,
    ) => Promise<Metadata> = analyzeTask,
  ) {
    const input = taskInputSchema.parse(raw)
    const metadata = metadataSchema.parse(
      await analyzer(input.title, input.description),
    )
    const source = `${input.title}\n${input.description}`
    const groundedLabel = (field: Metadata['project']) =>
      field &&
      field.name.trim() &&
      source.includes(field.evidence) &&
      field.evidence.includes(field.name)
        ? field.name
        : null
    const task: Task = {
      id: randomUUID(),
      ...input,
      summary: metadata.summary,
      tags: [...new Set(metadata.tags)],
      project: groundedLabel(metadata.project),
      context: groundedLabel(metadata.context),
      complexity: complexity(metadata, `${input.title}\n${input.description}`),
      status: 'todo',
      createdAt: this.now(),
    }
    this.store.addTask(task)
    return this.snapshot()
  }
}

/** Bridges the callback-based chat run to an async iterable the server function can stream. */
export async function* chatStream(
  service: SchedulingService,
  text: string,
  taskId: string | null,
  continueContext: boolean,
): AsyncGenerator<ChatEvent> {
  const queue: ChatEvent[] = []
  const status = { finished: false }
  let wake: (() => void) | null = null
  const push = (event: ChatEvent) => {
    queue.push(event)
    wake?.()
    wake = null
  }
  const run = safe(() =>
    service.chat(text, taskId, continueContext, push),
  ).then((result) => {
    push(
      result.ok
        ? { type: 'done', snapshot: result.value }
        : { type: 'failed', code: result.code },
    )
    status.finished = true
  })
  while (queue.length || !status.finished) {
    if (queue.length) yield queue.shift()!
    else await new Promise<void>((resolve) => (wake = resolve))
  }
  await run
}

let service: SchedulingService | undefined
export function getService() {
  return (service ??= new SchedulingService(getStore()))
}
