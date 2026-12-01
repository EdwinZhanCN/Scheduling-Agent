import { afterEach, describe, expect, it } from 'vitest'
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai'
import type { FauxResponseStep } from '@earendil-works/pi-ai'
import { Store } from './store.server'
import { SchedulingService } from './service.server'
import { createPiRunner } from './agent.server'
import type { ChatEvent, Interpretation } from '../domain/contracts'

const now = '2026-10-18T12:00:00Z'
const date = '2026-10-19'
const request = `Schedule Study on ${date} for 45 minutes, not before 15:30 and finish by 17:00`
const interpretation: Interpretation = {
  intent: 'create',
  eventId: null,
  title: 'Study',
  date,
  durationMinutes: 45,
  earliestStart: '15:30',
  latestEnd: '17:00',
  exactStart: null,
  spans: {
    date,
    durationMinutes: '45 minutes',
    earliestStart: '15:30',
    latestEnd: '17:00',
    exactStart: null,
  },
  usePreferences: false,
  clarification: null,
  metadata: {
    summary: 'Study',
    tags: ['study'],
    stages: [],
    externalDependency: null,
    scopeKnown: false,
  },
}
const call = (name: string, args: Record<string, unknown>) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' })
const say = (text: string) => fauxAssistantMessage(fauxText(text))

const stores: Store[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.close()
})
function setup(responses: FauxResponseStep[]) {
  const faux = fauxProvider()
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(responses)
  const store = new Store(':memory:')
  stores.push(store)
  const service = new SchedulingService(
    store,
    createPiRunner({ models, model: faux.getModel(), timeoutMs: 5000 }),
    () => now,
  )
  const events: ChatEvent[] = []
  const chat = (text: string) =>
    service.chat(text, null, true, (event) => events.push(event))
  return { store, faux, chat, events }
}

describe('pi agent runner', () => {
  it('reads, submits once, drafts a proposal and streams a grounded reply', async () => {
    const { chat, events } = setup([
      call('find_free_time', { date }),
      call('submit_interpretation', interpretation),
      say('A **Study** block is waiting for your approval.'),
    ])
    const state = await chat(request)
    expect(state.events).toHaveLength(0)
    expect(state.proposals).toHaveLength(1)
    expect(state.proposals[0].status).toBe('pending')
    const reply = state.messages.at(-1)!
    expect(reply.kind).toBe('proposal')
    expect(reply.text).toBe('A **Study** block is waiting for your approval.')
    expect(reply.steps?.map((step) => [step.tool, step.state])).toEqual([
      ['find_free_time', 'output-available'],
      ['submit_interpretation', 'output-available'],
    ])
    expect(reply.steps?.[0].output?.windows).toBeInstanceOf(Array)
    expect(events[0].type).toBe('accepted')
    expect(
      events
        .filter((event) => event.type === 'text')
        .map((event) => event.delta)
        .join(''),
    ).toBe('A **Study** block is waiting for your approval.')
  })
  it('blocks a second submission in the same request', async () => {
    const { chat } = setup([
      call('submit_interpretation', interpretation),
      call('submit_interpretation', { ...interpretation, title: 'Again' }),
      say('Done.'),
    ])
    const state = await chat(request)
    expect(state.proposals).toHaveLength(1)
    expect(state.proposals[0].title).toBe('Study')
    expect(state.messages.at(-1)?.steps?.[1].state).toBe('output-error')
  })
  it('lets the model correct an invalid interpretation', async () => {
    const { chat } = setup([
      call('submit_interpretation', { ...interpretation, date: '2026-99-99' }),
      call('submit_interpretation', interpretation),
      say('Fixed.'),
    ])
    const state = await chat(request)
    expect(state.proposals).toHaveLength(1)
    expect(state.messages.at(-1)?.steps?.[0].state).toBe('output-error')
  })
  it('fails closed when the model never submits', async () => {
    const { chat } = setup([say('I scheduled it for you!')])
    const state = await chat(request)
    expect(state.proposals).toHaveLength(0)
    expect(state.events).toHaveLength(0)
    expect(state.messages.at(-1)?.kind).toBe('error')
    expect(state.messages.at(-1)?.codes).toEqual(['invalid_model_output'])
  })
  it('maps provider failures to a visible error', async () => {
    const { chat } = setup([])
    const state = await chat(request)
    expect(state.messages.at(-1)?.codes).toEqual(['model_unavailable'])
    expect(state.proposals).toHaveLength(0)
  })
  it('keeps the deterministic text when the reply turn fails', async () => {
    const { chat } = setup([call('submit_interpretation', interpretation)])
    const state = await chat(request)
    expect(state.messages.at(-1)?.kind).toBe('proposal')
    expect(state.messages.at(-1)?.text).toBe('Study')
  })
})
