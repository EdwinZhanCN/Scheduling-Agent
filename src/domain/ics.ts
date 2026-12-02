import { Temporal } from 'temporal-polyfill'
import { DomainError } from './contracts'

/**
 * Deterministic iCalendar (RFC 5545) reader for one-time imports.
 *
 * Supported: timed VEVENTs with UTC, TZID (IANA) or floating times; DTEND or
 * DURATION; DAILY/WEEKLY RRULEs with INTERVAL, COUNT, UNTIL and plain BYDAY;
 * EXDATE; RECURRENCE-ID overrides; STATUS:CANCELLED. Anything else is reported
 * as skipped rather than guessed.
 */
export type IcsSkipReason =
  | 'all_day'
  | 'unsupported_recurrence'
  | 'unknown_timezone'
  | 'invalid_time'
  | 'cancelled'
  | 'too_many'
export type IcsEvent = {
  /** Stable across re-imports of the same file: derived from UID and occurrence start. */
  id: string
  title: string
  start: string
  end: string
}
export type IcsSkip = { title: string; reason: IcsSkipReason; count: number }
export type IcsParseResult = { events: IcsEvent[]; skipped: IcsSkip[] }
/** Server-computed review data; the browser never supplies event fields for import. */
export type IcsPreviewItem = IcsEvent & {
  /** Authorizes this occurrence from the exact file and timezone shown in the preview. */
  selectionId: string
  /** Already saved by an earlier import of the same calendar data. */
  duplicate: boolean
  /** Saved events this one overlaps. Overlaps are reported, not blocked. */
  conflicts: number
}
export type IcsPreview = { items: IcsPreviewItem[]; skipped: IcsSkip[] }

export const icsLimits = {
  /** Most events one import may produce. */
  events: 2000,
  /** Unbounded recurrences stop this many days after `now`. */
  horizonDays: 366,
  /** Iteration guard for a single recurrence rule. */
  iterations: 20000,
}
export const untitledEvent = 'Untitled event'

type Property = { name: string; params: Record<string, string>; value: string }
type Component = Map<string, Property[]>
type When =
  | { kind: 'date'; date: Temporal.PlainDate }
  | { kind: 'time'; value: Temporal.ZonedDateTime }
type Rule = {
  freq: 'DAILY' | 'WEEKLY'
  interval: number
  count: number | null
  until: When | null
  byday: number[] | null
}
class Skip extends Error {
  constructor(readonly reason: IcsSkipReason) {
    super(reason)
  }
}

const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const compatible = { disambiguation: 'compatible' } as const

function splitOutsideQuotes(text: string, separator: string, limit = Infinity) {
  const parts: string[] = []
  let quoted = false
  let from = 0
  for (let i = 0; i < text.length && parts.length < limit - 1; i++) {
    if (text[i] === '"') quoted = !quoted
    else if (text[i] === separator && !quoted) {
      parts.push(text.slice(from, i))
      from = i + 1
    }
  }
  parts.push(text.slice(from))
  return parts
}
function parseLine(line: string): Property | null {
  const parts = splitOutsideQuotes(line, ':', 2)
  if (parts.length < 2) return null
  const [head, value] = parts
  const [name, ...rawParams] = splitOutsideQuotes(head, ';')
  const params: Record<string, string> = {}
  for (const raw of rawParams) {
    const index = raw.indexOf('=')
    if (index > 0)
      params[raw.slice(0, index).toUpperCase()] = raw
        .slice(index + 1)
        .replace(/^"(.*)"$/, '$1')
  }
  return { name: name.toUpperCase(), params, value }
}
function readEvents(text: string): Component[] {
  const lines: string[] = []
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length)
      lines[lines.length - 1] += raw.slice(1)
    else lines.push(raw)
  }
  const stack: string[] = []
  const events: Component[] = []
  let current: Component | null = null
  let sawCalendar = false
  for (const line of lines) {
    if (!line.trim()) continue
    const property = parseLine(line)
    if (!property) continue
    if (property.name === 'BEGIN') {
      const kind = property.value.trim().toUpperCase()
      stack.push(kind)
      if (kind === 'VCALENDAR') sawCalendar = true
      if (kind === 'VEVENT' && !current) current = new Map()
    } else if (property.name === 'END') {
      const kind = stack.pop()
      if (kind === 'VEVENT' && current) {
        events.push(current)
        current = null
      }
    } else if (current && stack.at(-1) === 'VEVENT') {
      // Properties of nested components such as VALARM are ignored.
      const list = current.get(property.name) ?? []
      list.push(property)
      current.set(property.name, list)
    }
  }
  if (!sawCalendar) throw new DomainError('invalid_ics')
  return events
}

function unescapeText(value: string) {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) =>
    c === 'n' || c === 'N' ? '\n' : c,
  )
}
function zoneOf(tzid: string | undefined, fallback: string) {
  if (!tzid) return fallback
  for (const candidate of [tzid, tzid.replace(/^\/+/, '')]) {
    try {
      Temporal.PlainDate.from('2000-01-01').toZonedDateTime(candidate)
      return candidate
    } catch {
      // try the next spelling
    }
  }
  throw new Skip('unknown_timezone')
}
function parseValue(
  value: string,
  params: Record<string, string>,
  fallbackZone: string,
): When {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(
    value.trim(),
  )
  if (!match) throw new Skip('invalid_time')
  const [, y, mo, d, h, mi, s, utc] = match
  try {
    const date = Temporal.PlainDate.from(
      { year: +y, month: +mo, day: +d },
      { overflow: 'reject' },
    )
    if (!value.includes('T') || params.VALUE === 'DATE')
      return { kind: 'date', date }
    const wall = date.toPlainDateTime({
      hour: +h,
      minute: +mi,
      second: Math.min(+s, 59),
    })
    const zone = utc ? 'UTC' : zoneOf(params.TZID, fallbackZone)
    return { kind: 'time', value: wall.toZonedDateTime(zone, compatible) }
  } catch (error) {
    if (error instanceof Skip) throw error
    throw new Skip('invalid_time')
  }
}
function first(component: Component, name: string) {
  return component.get(name)?.[0]
}
function when(component: Component, name: string, zone: string) {
  const property = first(component, name)
  return property ? parseValue(property.value, property.params, zone) : null
}
function parseRule(value: string, zone: string): Rule | null {
  const parts = new Map<string, string>()
  for (const part of value.split(';')) {
    const index = part.indexOf('=')
    if (index > 0)
      parts.set(
        part.slice(0, index).toUpperCase(),
        part.slice(index + 1).toUpperCase(),
      )
  }
  const freq = parts.get('FREQ')
  if (freq !== 'DAILY' && freq !== 'WEEKLY') return null
  for (const key of parts.keys())
    if (!['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'WKST'].includes(key))
      return null
  const interval = Number(parts.get('INTERVAL') ?? '1')
  const count = parts.has('COUNT') ? Number(parts.get('COUNT')) : null
  if (!Number.isInteger(interval) || interval < 1) return null
  if (count !== null && (!Number.isInteger(count) || count < 1)) return null
  let byday: number[] | null = null
  if (parts.has('BYDAY')) {
    byday = []
    for (const day of parts.get('BYDAY')!.split(',')) {
      const index = weekdays.indexOf(day)
      if (index < 0) return null
      byday.push(index + 1)
    }
    byday.sort((a, b) => a - b)
  }
  const untilRaw = parts.get('UNTIL')
  const until = untilRaw ? parseValue(untilRaw, {}, zone) : null
  return { freq, interval, count, until, byday }
}
function expand(start: Temporal.ZonedDateTime, rule: Rule, horizon: number) {
  const zone = start.timeZoneId
  const time = start.toPlainTime()
  const firstDate = start.toPlainDate()
  const days =
    rule.byday ?? (rule.freq === 'WEEKLY' ? [firstDate.dayOfWeek] : null)
  const bounded = rule.count !== null || rule.until !== null
  const occurrences: Temporal.ZonedDateTime[] = []
  let produced = 0
  for (let step = 0; step < icsLimits.iterations; step++) {
    const candidates =
      rule.freq === 'DAILY'
        ? [firstDate.add({ days: step * rule.interval })].filter(
            (date) => !days || days.includes(date.dayOfWeek),
          )
        : days!.map((day) =>
            firstDate
              .subtract({ days: firstDate.dayOfWeek - 1 })
              .add({ weeks: step * rule.interval, days: day - 1 }),
          )
    for (const date of candidates) {
      if (Temporal.PlainDate.compare(date, firstDate) < 0) continue
      const value = date.toPlainDateTime(time).toZonedDateTime(zone, compatible)
      if (
        rule.until?.kind === 'date'
          ? Temporal.PlainDate.compare(date, rule.until.date) > 0
          : rule.until &&
            value.epochMilliseconds > rule.until.value.epochMilliseconds
      )
        return occurrences
      if (!bounded && value.epochMilliseconds > horizon) return occurrences
      // COUNT includes occurrences later removed by EXDATE (RFC 5545 §3.8.5.3).
      if (rule.count !== null && produced >= rule.count) return occurrences
      produced++
      occurrences.push(value)
      if (occurrences.length > icsLimits.events) return occurrences
    }
  }
  return occurrences
}
function occurrenceKey(value: When) {
  return value.kind === 'date'
    ? `D${value.date.toString()}`
    : String(value.value.epochMilliseconds)
}
/** Two independent 32-bit FNV-1a hashes; IDs only need to be stable, not secret. */
function stableId(text: string) {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (const byte of new TextEncoder().encode(text)) {
    a = Math.imul(a ^ byte, 0x01000193)
    b = Math.imul(b ^ byte, 0x5bd1e995)
  }
  return `ics-${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * Converts calendar text into timed events. `zone` interprets floating times;
 * `now` bounds open-ended recurrences.
 */
export function parseIcs(
  text: string,
  zone: string,
  now: string,
): IcsParseResult {
  const components = readEvents(text)
  const horizon = Temporal.Instant.from(now).add({
    hours: 24 * icsLimits.horizonDays,
  }).epochMilliseconds
  // Overrides replace the master occurrence they name, even when cancelled.
  const overridden = new Map<string, Set<string>>()
  for (const component of components) {
    const uid = first(component, 'UID')?.value.trim()
    if (!uid) continue
    try {
      const recurrence = when(component, 'RECURRENCE-ID', zone)
      if (recurrence) {
        const set = overridden.get(uid) ?? new Set()
        set.add(occurrenceKey(recurrence))
        overridden.set(uid, set)
      }
    } catch {
      // An unreadable RECURRENCE-ID cannot replace anything.
    }
  }
  const events = new Map<string, IcsEvent>()
  const skipped = new Map<string, IcsSkip>()
  const skip = (title: string, reason: IcsSkipReason, count = 1) => {
    const key = `${reason}\u0000${title}`
    const entry = skipped.get(key) ?? { title, reason, count: 0 }
    entry.count += count
    skipped.set(key, entry)
  }
  for (const component of components) {
    const summary = first(component, 'SUMMARY')
    const title =
      (summary ? unescapeText(summary.value).trim().slice(0, 160) : '') ||
      untitledEvent
    try {
      if (
        first(component, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED'
      )
        throw new Skip('cancelled')
      const start = when(component, 'DTSTART', zone)
      if (!start) throw new Skip('invalid_time')
      if (start.kind === 'date') throw new Skip('all_day')
      const endValue = when(component, 'DTEND', zone)
      const durationValue = first(component, 'DURATION')?.value.trim()
      let end: Temporal.ZonedDateTime
      if (endValue) {
        if (endValue.kind === 'date') throw new Skip('invalid_time')
        end = endValue.value
      } else if (durationValue) {
        try {
          end = start.value.add(Temporal.Duration.from(durationValue))
        } catch {
          throw new Skip('invalid_time')
        }
      } else throw new Skip('invalid_time')
      const length = start.value.until(end)
      if (length.sign <= 0) throw new Skip('invalid_time')
      const uid = first(component, 'UID')?.value.trim() || ''
      // Without a UID, title plus occurrence start is the best stable identity.
      const identity = uid || `title:${title}`
      const recurrence = when(component, 'RECURRENCE-ID', zone)
      const ruleValue = first(component, 'RRULE')?.value
      let starts: { value: Temporal.ZonedDateTime; key: string }[]
      if (recurrence || !ruleValue) {
        if (component.has('RDATE')) throw new Skip('unsupported_recurrence')
        starts = [
          {
            value: start.value,
            key: recurrence ? occurrenceKey(recurrence) : occurrenceKey(start),
          },
        ]
      } else {
        if (component.has('RDATE') || (component.get('RRULE')?.length ?? 0) > 1)
          throw new Skip('unsupported_recurrence')
        const rule = parseRule(ruleValue, start.value.timeZoneId)
        if (!rule) throw new Skip('unsupported_recurrence')
        const excluded = new Set(overridden.get(uid) ?? [])
        for (const property of component.get('EXDATE') ?? [])
          for (const value of property.value.split(','))
            excluded.add(
              occurrenceKey(
                parseValue(value, property.params, start.value.timeZoneId),
              ),
            )
        starts = expand(start.value, rule, horizon)
          .map((value) => ({
            value,
            key: occurrenceKey({ kind: 'time', value }),
          }))
          .filter(
            ({ value, key }) =>
              !excluded.has(key) &&
              !excluded.has(`D${value.toPlainDate().toString()}`),
          )
      }
      for (const occurrence of starts) {
        const id = stableId(`${identity}\u0000${occurrence.key}`)
        if (events.has(id)) continue
        if (events.size >= icsLimits.events) {
          skip(title, 'too_many')
          continue
        }
        events.set(id, {
          id,
          title,
          start: occurrence.value.toInstant().toString(),
          end: occurrence.value.add(length).toInstant().toString(),
        })
      }
    } catch (error) {
      if (error instanceof Skip) skip(title, error.reason)
      else throw error
    }
  }
  return {
    events: [...events.values()].sort(
      (a, b) =>
        Temporal.Instant.compare(a.start, b.start) || a.id.localeCompare(b.id),
    ),
    skipped: [...skipped.values()],
  }
}
