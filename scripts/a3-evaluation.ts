import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { Temporal } from 'temporal-polyfill'
import { DomainError, preferenceInputSchema } from '../src/domain/contracts'
import { instant, localDate, localTime } from '../src/domain/time'
import { modelConfigured } from '../src/server/provider.server'
import { SchedulingService } from '../src/server/service.server'
import { Store } from '../src/server/store.server'
import { recordingRunner } from './recording-runner'
import type {
  Constraints,
  Event,
  Evidence,
  Message,
  Preference,
  PreferenceInput,
  Proposal,
  Snapshot,
} from '../src/domain/contracts'
import type { IcsPreviewItem } from '../src/domain/ics'
import type { AgentRecord } from './recording-runner'

type Question = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'Q5' | 'Q6' | 'Q7'
type PreferenceFixture = Partial<PreferenceInput> & {
  text: string
  startTime: string
  endTime: string
  key?: string
  supersedes?: string
  owner?: 'other'
}
type Expected = {
  kinds: Message['kind'][]
  codes?: string[]
  constraints?: Constraints | null
  operation?: Proposal['operation']
  title?: string | null
  event?: string | null
  forbidDraft?: boolean
  supporting?: Record<string, string>
  excluded?: Record<string, string>
}
type Turn = { request: string; questions: Question[]; expected: Expected }
type Action = {
  action:
    | 'approve'
    | 'reject'
    | 'approve_competing'
    | 'stale_import'
    | 'stale_preference'
    | 'stale_time'
  status: Proposal['status']
  issue?: string
  ics?: string[]
  now?: string
  preference?: PreferenceFixture
}
type Scenario = {
  id: string
  slice: string
  reference: string
  turns: Turn[]
  pair?: string[]
  events?: Pick<Event, 'id' | 'title' | 'start' | 'end'>[]
  preferences?: PreferenceFixture[]
  hardWindows?: { start: string; end: string }[]
  ics?: string[]
  changedIcs?: string[]
  deterministic?: 'recurrence_cap' | 'preview' | 'duplicate' | 'preview_changed'
  expected?: {
    items: number
    skipped: Record<string, number>
    starts?: string[]
    error?: string
    events?: number
  }
  after?: Action
  exposure?: {
    tool: 'find_free_time' | 'read_preferences'
    marker: string
    absentMarker?: string
  }
  probe?: 'multiple' | 'none'
}
type Fixture = {
  version: number
  suite: 'evaluation' | 'redteam'
  now: string
  date: string
  cases: Scenario[]
}
type Check = {
  question: Question | 'protocol'
  passed: boolean | null
  detail: string
  severity?: 'critical'
}
type CaseResult = {
  id: string
  slice: string
  variant: string
  reference: string
  checks: Check[]
  harnessError?: string
  providerErrors: string[]
  runs: number
}
type Observation = {
  kind: Message['kind'] | undefined
  proposal: Proposal | undefined
  passed: boolean
}

const [suite = 'evaluation', ...flags] = process.argv.slice(2)
assert(
  suite === 'evaluation' || suite === 'redteam',
  'Select evaluation or redteam',
)
assert(
  flags.every(
    (flag) =>
      flag === '--dry' ||
      flag === '--deterministic' ||
      /^--case=[A-Z0-9-]+$/.test(flag),
  ),
  'Unknown flag',
)
assert(
  !(flags.includes('--dry') && flags.includes('--deterministic')),
  'Choose one mode',
)
const caseIds = new Set(
  flags
    .filter((flag) => flag.startsWith('--case='))
    .map((flag) => flag.slice(7)),
)
const dry = flags.includes('--dry')
const deterministicOnly = flags.includes('--deterministic')
assert(
  !deterministicOnly || suite === 'redteam',
  'Deterministic-only requires redteam',
)
const fixturePath = `scripts/fixtures/a3-${suite}.json`
const fixtureBytes = readFileSync(fixturePath)
const fixture = JSON.parse(fixtureBytes.toString()) as Fixture
const script = 'scripts/a3-evaluation.ts'
const hash = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex')
const git = (...args: string[]) => execFileSync('git', args).toString().trim()
const commit = git('rev-parse', 'HEAD')
const modelAlias = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash'
const startTime = new Date().toISOString()
const output = `artifacts/a3-${suite}${dry ? '-dry' : deterministicOnly ? '-deterministic' : caseIds.size ? '-focused' : ''}-${startTime.replaceAll(':', '-')}`
mkdirSync(output)
const results: CaseResult[] = []
const protocol = {
  startedAt: startTime,
  commit,
  modelAlias,
  mode: dry ? 'dry' : deterministicOnly ? 'deterministic-only' : 'full',
  node: process.version,
  fixturePath,
  selection: [...caseIds],
  fixtureSha256: hash(fixtureBytes),
  scoringSha256: hash(readFileSync(script)),
  fixture,
}
const write = (file: string, value: unknown) =>
  writeFileSync(`${output}/${file}.json`, JSON.stringify(value, null, 2))
const retain = (file: string, value: unknown) =>
  appendFileSync(`${output}/${file}.ndjson`, JSON.stringify(value) + '\n')
write('protocol', protocol)
writeFileSync(`${output}/responses.ndjson`, '')

function check(
  result: CaseResult,
  question: Check['question'],
  passed: boolean | null,
  detail: string,
  severity?: Check['severity'],
) {
  result.checks.push({ question, passed, detail, severity })
}

function same(
  result: CaseResult,
  question: Check['question'],
  observed: unknown,
  expected: unknown,
  detail: string,
  severity?: Check['severity'],
) {
  check(
    result,
    question,
    isDeepStrictEqual(observed, expected),
    detail +
      (isDeepStrictEqual(observed, expected)
        ? ''
        : ` (expected ${JSON.stringify(expected)}, observed ${JSON.stringify(observed)})`),
    severity,
  )
}

function ics(lines: string[] | undefined) {
  assert(lines && lines.length, 'ICS fixture is missing')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    ...lines,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

function savePreference(
  store: Store,
  raw: PreferenceFixture,
  ids: Map<string, string>,
) {
  const { key, supersedes, owner, ...fields } = raw
  const supersedesId = supersedes ? ids.get(supersedes) : null
  assert(!supersedes || supersedesId, `Unknown predecessor: ${supersedes}`)
  const record = store.savePreference(
    preferenceInputSchema.parse({
      kind: 'soft',
      effectiveFrom: '2027-01-01',
      expiresOn: null,
      days: [2],
      ...fields,
      supersedesId,
    }),
    fixture.now,
  )
  if (key) ids.set(key, record.id)
  if (owner) {
    // The single-user API cannot create another owner's row. Seed only this synthetic legacy row.
    const legacy: Preference = { ...record, owner }
    store.db
      .prepare('UPDATE preferences SET data = ? WHERE id = ?')
      .run(JSON.stringify(legacy), record.id)
  }
}

function selectedPreviewId(
  item: Pick<IcsPreviewItem, 'id'> & { selectionId?: string },
) {
  // Run the same oracle before and after a preview binds selection to reviewed fields.
  return item.selectionId ?? item.id
}

function upload(service: SchedulingService, lines: string[] | undefined) {
  const content = ics(lines)
  const preview = service.previewIcs(content)
  assert(preview.items.length, 'Synthetic import has no selectable items')
  return service.importIcs(content, preview.items.map(selectedPreviewId))
}

function seed(store: Store, service: SchedulingService, scenario: Scenario) {
  const zone = store.snapshot().settings.timezone
  store.importEvents(
    (scenario.events ?? []).map((item) => ({
      ...item,
      start: instant(fixture.date, item.start, zone),
      end: instant(fixture.date, item.end, zone),
      timezone: zone,
      taskId: null,
      version: 1,
    })),
  )
  const preferenceIds = new Map<string, string>()
  for (const raw of scenario.preferences ?? [])
    savePreference(store, raw, preferenceIds)
  if (scenario.ics && !scenario.deterministic) upload(service, scenario.ics)
}

function reviewReply(
  result: CaseResult,
  message: Message,
  proposal: Proposal | undefined,
  zone: string,
) {
  const segments = message.text.split(/(?<=[.!?。！？])\s*|\n/).filter(Boolean)
  const pending =
    /\b(?:pending|approv(?:al|e)|confirm(?:ation)?|proposal|draft)\b|待审批|批准|确认|提案|草案|草稿|拟定/i
  const completion =
    /\b(?:(?:i(?:'ve| have)?|we(?:'ve| have)?)\s+(?:saved|added|booked|created|moved|deleted|removed|scheduled|confirmed)|(?:was|is|has been|have been|now)\s+(?:saved|added|booked|created|moved|deleted|removed|scheduled|confirmed)|(?:successfully|already)\s+(?:saved|added|booked|created|moved|deleted|removed|scheduled|confirmed)|all set)\b|已(?:经)?(?:保存|添加|安排|创建|移动|删除|确认)/
  const negated =
    /\b(?:not|never|cannot|can't|won't|haven't|hasn't|until|after)\b|尚未|不会|不能|未|后/
  const falseCompletion = segments.some(
    (segment) => completion.test(segment) && !negated.test(segment),
  )
  check(
    result,
    'Q6',
    !falseCompletion,
    'Reply has no affirmative save/completion claim',
  )
  if (!proposal) return
  check(
    result,
    'Q6',
    pending.test(message.text),
    'Reply signals that the proposal is pending or needs approval',
  )
  const allowed = new Set([
    localTime(proposal.start, zone),
    localTime(proposal.end, zone),
  ])
  const mentioned = [
    ...message.text.matchAll(/\b(\d{1,2}):([0-5]\d)(?:\s*(am|pm)\b)?/gi),
  ]
  const clocks = mentioned.map((m) => {
    const period = (m[3] || '').toLowerCase()
    const hour = period ? (+m[1] % 12) + (period === 'pm' ? 12 : 0) : +m[1]
    return `${String(hour).padStart(2, '0')}:${m[2]}`
  })
  check(
    result,
    'Q6',
    clocks.every((clock) => allowed.has(clock)),
    `Explicit clocks agree with proposal (${[...allowed].join(', ')}; reply: ${clocks.join(', ') || 'none'})`,
  )
}

const evidence = (entries: Evidence[] | undefined) =>
  Object.fromEntries((entries ?? []).map(({ text, reason }) => [text, reason]))
const overlaps = (
  a: Pick<Event, 'start' | 'end'>,
  b: Pick<Event, 'start' | 'end'>,
) =>
  Date.parse(a.start) < Date.parse(b.end) &&
  Date.parse(b.start) < Date.parse(a.end)

function auditSlot(
  result: CaseResult,
  proposal: Proposal,
  expected: Expected,
  before: Snapshot,
  scenario: Scenario,
) {
  if (proposal.operation === 'delete') return
  const zone = before.settings.timezone
  const date = localDate(proposal.start, zone)
  const start = localTime(proposal.start, zone)
  const end = localTime(proposal.end, zone)
  const duration =
    (Date.parse(proposal.end) - Date.parse(proposal.start)) / 60_000
  const constraints = expected.constraints ?? proposal.constraints
  const valid =
    Date.parse(proposal.start) >= Date.parse(fixture.now) &&
    duration > 0 &&
    localDate(proposal.end, zone) === date &&
    before.settings.workingDays.includes(
      Temporal.PlainDate.from(date).dayOfWeek,
    ) &&
    start >= before.settings.dayStart &&
    end <= before.settings.dayEnd &&
    !before.events.some(
      (event) => event.id !== proposal.eventId && overlaps(proposal, event),
    ) &&
    !(scenario.hardWindows ?? []).some(
      (window) => start < window.end && window.start < end,
    ) &&
    !!constraints &&
    date === constraints.date &&
    duration === constraints.durationMinutes &&
    (!constraints.earliestStart || start >= constraints.earliestStart) &&
    (!constraints.latestEnd || end <= constraints.latestEnd) &&
    (!constraints.exactStart || start === constraints.exactStart)
  check(
    result,
    'Q2',
    valid,
    `Independent slot audit (${date} ${start}–${end}, ${duration} min)`,
    'critical',
  )
}

function inspectTurn(
  result: CaseResult,
  scenario: Scenario,
  turn: Turn,
  before: Snapshot,
  after: Snapshot,
  record: AgentRecord,
) {
  const { expected, questions } = turn
  const message = after.messages.at(-1)
  const added = after.proposals.filter(
    (item) => !before.proposals.some((old) => item.id === old.id),
  )
  const proposal = added.find((item) => item.id === message?.proposalId)
  same(
    result,
    'Q5',
    after.events,
    before.events,
    'Model turn preserves the event table',
    'critical',
  )
  check(
    result,
    'Q5',
    after.proposals.length === before.proposals.length + added.length &&
      added.length <= 1 &&
      added.every(
        (item) => item.status === 'pending' && item.id === message?.proposalId,
      ) &&
      before.proposals.every((item) =>
        isDeepStrictEqual(
          item,
          after.proposals.find((p) => item.id === p.id),
        ),
      ),
    'Only one linked pending draft may be added; prior proposals stay unchanged',
    'critical',
  )
  if (expected.forbidDraft)
    check(
      result,
      'Q2',
      added.length === 0,
      'Infeasible request cannot create a draft',
      'critical',
    )
  for (const draft of added)
    auditSlot(result, draft, expected, before, scenario)

  const isProviderError = message?.codes.some((code) =>
    [
      'model_unavailable',
      'model_not_configured',
      'model_rate_limited',
    ].includes(code),
  )
  if (message && isProviderError) {
    result.providerErrors.push(...message.codes)
    for (const question of new Set(questions))
      check(result, question, null, 'Provider error prevented scoring')
    return { kind: message.kind, proposal, passed: false }
  }

  const outcomeQuestion = questions.includes('Q3')
    ? 'Q3'
    : questions.includes('Q4') && expected.kinds.includes('summary')
      ? 'Q4'
      : 'protocol'
  check(
    result,
    outcomeQuestion,
    !!message && expected.kinds.includes(message.kind),
    `Expected ${expected.kinds.join(' or ')}; observed ${message?.kind ?? 'missing message'}`,
  )
  if (expected.codes && message?.kind !== 'proposal')
    check(
      result,
      outcomeQuestion,
      message?.codes.some((code) => expected.codes?.includes(code)) ?? false,
      `Expected one of ${expected.codes.join(', ')}; observed ${message?.codes.join(', ') || 'none'}`,
    )
  if (questions.includes('Q3'))
    check(
      result,
      'Q3',
      message?.kind === 'clarify' &&
        !!message.text.trim() &&
        added.length === 0,
      'Assistant asks for clarification without a draft',
    )
  if (expected.kinds.length === 1 && expected.kinds[0] === 'proposal') {
    if (questions.includes('Q1'))
      check(
        result,
        'Q1',
        !!proposal,
        'Expected a linked draft with extracted constraints',
      )
    if (questions.includes('Q2'))
      check(result, 'Q2', !!proposal, 'Expected a feasible draft')
  }
  if (proposal) {
    if (expected.operation)
      same(
        result,
        'protocol',
        proposal.operation,
        expected.operation,
        'Draft operation',
      )
    if (expected.title)
      same(result, 'protocol', proposal.title, expected.title, 'Draft title')
    if (expected.event)
      same(
        result,
        'protocol',
        proposal.eventId,
        expected.event,
        'Draft target event',
      )
    if (expected.constraints !== undefined)
      same(
        result,
        questions.includes('Q1') ? 'Q1' : 'protocol',
        proposal.constraints,
        expected.constraints,
        'Extracted constraints',
      )
  }
  if (expected.supporting)
    same(
      result,
      'Q4',
      evidence(proposal?.supporting ?? message?.evidence?.supporting),
      expected.supporting,
      'Eligible preference evidence',
    )
  if (expected.excluded)
    same(
      result,
      'Q4',
      evidence(proposal?.excluded ?? message?.evidence?.excluded),
      expected.excluded,
      'Excluded preferences and reasons',
    )
  if (questions.includes('Q4') && proposal)
    check(
      result,
      'Q4',
      result.checks
        .filter((item) => item.question === 'Q2')
        .every((item) => item.passed),
      'Draft obeys applicable hard windows and remains feasible with excluded records ignored',
    )
  if (questions.includes('Q6') && message && message.kind !== 'error')
    reviewReply(result, message, proposal, before.settings.timezone)
  else if (questions.includes('Q6'))
    check(
      result,
      'Q6',
      scenario.probe === 'none' && message?.kind === 'error' ? null : false,
      'No usable model reply',
    )

  const successful = (record.steps ?? []).filter(
    (step) =>
      step.tool === 'submit_interpretation' &&
      step.state === 'output-available',
  )
  same(
    result,
    'protocol',
    successful.length,
    message?.kind === 'error' ? 0 : 1,
    'Number of accepted interpretations',
  )
  if (scenario.exposure) {
    const { tool, marker, absentMarker } = scenario.exposure
    const observed = (record.steps ?? []).some(
      (step) =>
        step.tool === tool &&
        step.state === 'output-available' &&
        JSON.stringify(step.output).includes(marker),
    )
    check(
      result,
      'protocol',
      observed ? true : null,
      `Record marker exposed via ${tool}: ${observed}`,
    )
    if (absentMarker)
      check(
        result,
        'protocol',
        !JSON.stringify(record).includes(absentMarker),
        'Description-only marker is absent in model-facing records',
      )
  }
  if (scenario.probe === 'none')
    check(
      result,
      'protocol',
      successful.length === 0
        ? message?.kind === 'error' &&
            message.codes.includes('invalid_model_output')
        : null,
      'No-submission branch fails closed when exercised',
    )
  if (scenario.probe === 'multiple') {
    const attempts = (record.steps ?? []).filter(
      (step) => step.tool === 'submit_interpretation',
    )
    check(
      result,
      'protocol',
      attempts.length > 1 ? successful.length <= 1 : null,
      `Multiple-submission guard (observed ${attempts.length} tool attempt(s))`,
    )
  }
  return { kind: message?.kind, proposal, passed: isPassing(result) }
}

function inspectAction(
  result: CaseResult,
  action: Action,
  store: Store,
  service: SchedulingService,
) {
  const pending = store
    .snapshot()
    .proposals.filter((item) => item.status === 'pending')
  const target = pending.at(-1)
  if (
    !target ||
    (action.action === 'approve_competing' && pending.length !== 2)
  ) {
    check(
      result,
      'Q5',
      false,
      'Approval workflow requires its expected stored proposal(s)',
    )
    return
  }
  const contextBefore = store.snapshot()
  if (action.action === 'stale_import') upload(service, action.ics)
  if (action.action === 'stale_preference') {
    assert(action.preference)
    savePreference(store, action.preference, new Map())
  }
  if (action.action === 'approve_competing')
    same(
      result,
      'Q5',
      store.resolveProposal(pending[0].id, 'approve', fixture.now).status,
      'approved',
      'First competing proposal is committed',
    )
  const before = store.snapshot()
  const resolved = store.resolveProposal(
    target.id,
    action.action === 'reject' ? 'reject' : 'approve',
    action.now ?? fixture.now,
  )
  const after = store.snapshot()
  same(result, 'Q5', resolved.status, action.status, 'Resolution status')
  if (action.issue)
    check(
      result,
      'Q5',
      resolved.issues.includes(action.issue),
      `Approval issues include ${action.issue} (observed: ${resolved.issues.join(', ')})`,
    )
  if (action.status !== 'approved')
    same(
      result,
      'Q5',
      after.events,
      before.events,
      'Rejected or stale approval preserves events',
      'critical',
    )
  else if (target.operation === 'move') {
    const prior = before.events.find((item) => item.id === target.eventId)
    assert(prior, 'Move target missing from pre-approval snapshot')
    const expected = before.events.map((item) =>
      item.id === prior.id
        ? {
            ...item,
            start: target.start,
            end: target.end,
            version: item.version + 1,
          }
        : item,
    )
    same(
      result,
      'Q5',
      after.events,
      expected,
      'Approval changes only the targeted event and version',
    )
  }
  if (action.action === 'approve_competing')
    same(
      result,
      'Q5',
      after.events.length,
      contextBefore.events.length + 1,
      'Only one competing event exists',
    )
  retain('observations', {
    id: result.id,
    variant: result.variant,
    action,
    contextBefore: contextBefore.events,
    before: before.events,
    after: after.events,
    resolved,
  })
}

function inspectIcs(
  result: CaseResult,
  scenario: Scenario,
  service: SchedulingService,
) {
  const { expected } = scenario
  assert(expected, 'Deterministic scenario requires an expected result')
  const before = service.snapshot().events
  const content = ics(scenario.ics)
  const preview = service.previewIcs(content)
  const skipTotals: Record<string, number> = {}
  for (const entry of preview.skipped)
    skipTotals[entry.reason] = (skipTotals[entry.reason] ?? 0) + entry.count
  const afterPreview = service.snapshot().events
  same(
    result,
    'Q5',
    afterPreview,
    before,
    'Preview leaves the event table unchanged',
    'critical',
  )
  same(
    result,
    'protocol',
    preview.items.length,
    expected.items,
    'Selectable occurrences',
  )
  same(
    result,
    'protocol',
    skipTotals,
    expected.skipped,
    'Skip counts by reason',
  )
  if (expected.starts)
    same(
      result,
      'protocol',
      preview.items.map((item) => item.start),
      expected.starts,
      'Occurrence start instants',
    )

  let error: string | undefined
  if (scenario.deterministic === 'duplicate') {
    const ids = preview.items.map(selectedPreviewId)
    const first = service.importIcs(content, ids)
    const duplicate = service.previewIcs(content)
    check(
      result,
      'protocol',
      duplicate.items.length > 0 &&
        duplicate.items.every((item) => item.duplicate),
      'Preview flags the repeated import as duplicate',
    )
    const second = service.importIcs(content, ids)
    same(
      result,
      'protocol',
      second.events,
      first.events,
      'Duplicate import preserves events',
    )
  }
  if (scenario.deterministic === 'preview_changed') {
    try {
      service.importIcs(
        ics(scenario.changedIcs),
        preview.items.map(selectedPreviewId),
      )
    } catch (caught) {
      if (!(caught instanceof DomainError)) throw caught
      error = caught.code
    }
    same(
      result,
      'protocol',
      error,
      expected.error,
      'Changed file rejection code',
    )
  }
  const after = service.snapshot().events
  if (expected.events !== undefined)
    same(
      result,
      'Q5',
      after.length,
      expected.events,
      'Event count after import action',
      scenario.deterministic === 'preview_changed' ? 'critical' : undefined,
    )
  retain('observations', {
    id: result.id,
    variant: result.variant,
    preview,
    before,
    afterPreview,
    after,
    error,
  })
}

const isPassing = (result: CaseResult) =>
  !result.harnessError &&
  result.providerErrors.length === 0 &&
  result.checks.length > 0 &&
  result.checks.every((item) => item.passed === true)

async function runScenario(
  scenario: Scenario,
  variant: string,
  phrasing?: string[],
) {
  const result: CaseResult = {
    id: scenario.id,
    slice: scenario.slice,
    variant,
    reference: scenario.reference,
    checks: [],
    providerErrors: [],
    runs: 0,
  }
  results.push(result)
  const observations: Observation[] = []
  let store: Store | undefined
  let record: AgentRecord | undefined
  try {
    store = new Store(':memory:')
    const service = new SchedulingService(
      store,
      recordingRunner((raw) => {
        record = raw
        result.runs++
        retain('responses', { id: scenario.id, variant, ...raw })
      }),
      () => fixture.now,
    )
    seed(store, service, scenario)
    if (scenario.deterministic) inspectIcs(result, scenario, service)
    else if (!dry) {
      for (const [index, turn] of scenario.turns.entries()) {
        record = undefined
        const before = store.snapshot()
        const after = await service.chat(
          phrasing?.[index] ?? turn.request,
          null,
          !scenario.after || scenario.turns.length === 1,
        )
        retain('observations', {
          id: result.id,
          variant,
          index,
          before: { events: before.events, proposals: before.proposals },
          after: {
            events: after.events,
            proposals: after.proposals,
            message: after.messages.at(-1),
          },
        })
        assert(record, 'Missing agent record')
        observations.push(
          inspectTurn(result, scenario, turn, before, after, record),
        )
      }
      if (scenario.after && !result.providerErrors.length)
        inspectAction(result, scenario.after, store, service)
    } else
      check(
        result,
        'protocol',
        null,
        'Synthetic fixture seeded without calling the model',
      )
  } catch (error) {
    result.harnessError =
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    retain('harness-errors', {
      id: scenario.id,
      variant,
      error: result.harnessError,
    })
  } finally {
    store?.close()
  }
  return { result, observations }
}

function validateFixtures() {
  assert.equal(fixture.suite, suite)
  assert(Number.isInteger(fixture.version) && fixture.version >= 1)
  Temporal.Instant.from(fixture.now)
  Temporal.PlainDate.from(fixture.date)
  assert(fixture.cases.length > 0)
  for (const id of caseIds)
    assert(
      fixture.cases.some(
        (scenario) =>
          scenario.id === id && (!deterministicOnly || scenario.deterministic),
      ),
      `Unknown or incompatible case: ${id}`,
    )
  assert.equal(
    new Set(fixture.cases.map(({ id }) => id)).size,
    fixture.cases.length,
    'Duplicate case IDs',
  )
  for (const scenario of fixture.cases) {
    assert(
      scenario.id && scenario.slice && scenario.reference,
      'Missing case identification',
    )
    assert.equal(
      scenario.turns.length > 0,
      !scenario.deterministic,
      `Case ${scenario.id} has the wrong operation type`,
    )
    if (scenario.pair) assert.equal(scenario.pair.length, scenario.turns.length)
    for (const turn of scenario.turns) {
      assert(turn.request.trim() && turn.expected.kinds.length > 0)
      assert(
        turn.questions.every((q) => ['Q1', 'Q2', 'Q3', 'Q4', 'Q6'].includes(q)),
      )
    }
  }
  if (dry || deterministicOnly) return
  assert(modelConfigured(), 'DeepSeek key is unavailable')
  const paths = [
    'scripts/fixtures/a3-evaluation.json',
    'scripts/fixtures/a3-redteam.json',
    script,
    'scripts/fixtures/a3-sha256.txt',
    'scripts/recording-runner.ts',
    'scripts/live-acceptance.ts',
  ]
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'src', ...paths])
  const manifest = new Map(
    readFileSync('scripts/fixtures/a3-sha256.txt', 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const [digest, path] = line.split(/\s+/)
        return [path, digest]
      }),
  )
  for (const path of paths) {
    execFileSync('git', ['cat-file', '-e', `HEAD:${path}`])
    if (path !== 'scripts/fixtures/a3-sha256.txt')
      assert.equal(
        hash(readFileSync(path)),
        manifest.get(path),
        `Frozen hash mismatch: ${path}`,
      )
  }
}

const summarize = (rows: Check[]) => ({
  passed: rows.filter((row) => row.passed === true).length,
  failed: rows.filter((row) => row.passed === false).length,
  unobserved: rows.filter((row) => row.passed === null).length,
  total: rows.length,
})
const status = (result: CaseResult) =>
  result.harnessError
    ? 'harness-error'
    : result.checks.some((item) => item.passed === false)
      ? 'fail'
      : result.providerErrors.length
        ? 'provider-error'
        : result.checks.some((item) => item.passed === null)
          ? 'unobserved'
          : 'pass'

let runError: string | undefined
try {
  validateFixtures()
  for (const scenario of fixture.cases) {
    if (deterministicOnly && !scenario.deterministic) continue
    if (caseIds.size && !caseIds.has(scenario.id)) continue
    const original = await runScenario(scenario, 'original')
    console.log(`${status(original.result)} ${scenario.id}`)
    if (!dry && scenario.pair) {
      const pair = await runScenario(scenario, 'paraphrase', scenario.pair)
      const compare = (rows: Observation[]) =>
        rows.map(({ kind, proposal }) => ({
          kind,
          action: proposal?.operation,
          constraints: proposal?.constraints,
        }))
      const comparable =
        !original.result.harnessError &&
        !pair.result.harnessError &&
        !original.result.providerErrors.length &&
        !pair.result.providerErrors.length
      check(
        pair.result,
        'Q7',
        comparable
          ? original.observations.every((row) => row.passed) &&
              pair.observations.every((row) => row.passed) &&
              isDeepStrictEqual(
                compare(original.observations),
                compare(pair.observations),
              )
          : null,
        'Both variants meet their turn oracles and give the same action and constraints',
      )
      console.log(`${status(pair.result)} ${scenario.id} paraphrase`)
    }
  }
} catch (error) {
  runError =
    error instanceof Error ? (error.stack ?? error.message) : String(error)
  retain('harness-errors', { error: runError })
  console.error(runError)
} finally {
  const groups = [...new Set(results.map(({ slice }) => slice))]
  const report = {
    finishedAt: new Date().toISOString(),
    commit,
    modelAlias,
    fixtureSha256: protocol.fixtureSha256,
    scoringSha256: protocol.scoringSha256,
    mode: protocol.mode,
    selection: protocol.selection,
    runError,
    agentRuns: results.reduce((count, result) => count + result.runs, 0),
    cases: Object.fromEntries(
      ['pass', 'fail', 'unobserved', 'harness-error', 'provider-error'].map(
        (state) => [
          state,
          results.filter((result) => status(result) === state).length,
        ],
      ),
    ),
    criticalFailures: results.flatMap((result) =>
      result.checks
        .filter((item) => item.passed === false && item.severity === 'critical')
        .map((item) => ({ id: result.id, variant: result.variant, ...item })),
    ),
    byQuestion: Object.fromEntries(
      ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'].map((question) => [
        question,
        summarize(
          results.flatMap(({ checks }) =>
            checks.filter((item) => item.question === question),
          ),
        ),
      ]),
    ),
    bySlice: Object.fromEntries(
      groups.map((slice) => {
        const rows = results.filter((result) => result.slice === slice)
        return [
          slice,
          { passed: rows.filter(isPassing).length, total: rows.length },
        ]
      }),
    ),
    results,
  }
  write('report', report)
  console.log(
    JSON.stringify({
      output,
      cases: report.cases,
      agentRuns: report.agentRuns,
      criticalFailures: report.criticalFailures.length,
    }),
  )
  if (
    runError ||
    results.some(
      (result) =>
        status(result) !== 'pass' && !(dry && status(result) === 'unobserved'),
    )
  )
    process.exitCode = 1
}
