import { describe, expect, it } from 'vitest'
import { DomainError } from './contracts'
import { parseIcs } from './ics'
import { localTime } from './time'

const zone = 'America/New_York'
const now = '2026-10-18T12:00:00Z'
const calendar = (...events: string[][]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n')

describe('parseIcs', () => {
  it('reads UTC, TZID and floating times as instants', () => {
    const { events, skipped } = parseIcs(
      calendar(
        [
          'UID:a',
          'SUMMARY:UTC',
          'DTSTART:20261019T140000Z',
          'DTEND:20261019T150000Z',
        ],
        [
          'UID:b',
          'SUMMARY:Zoned',
          'DTSTART;TZID=Europe/London:20261020T090000',
          'DTEND;TZID=Europe/London:20261020T100000',
        ],
        [
          'UID:c',
          'SUMMARY:Floating',
          'DTSTART:20261021T090000',
          'DURATION:PT1H30M',
        ],
      ),
      zone,
      now,
    )
    expect(skipped).toEqual([])
    expect(
      events.map(({ title, start, end }) => ({ title, start, end })),
    ).toEqual([
      {
        title: 'UTC',
        start: '2026-10-19T14:00:00Z',
        end: '2026-10-19T15:00:00Z',
      },
      {
        title: 'Zoned',
        start: '2026-10-20T08:00:00Z',
        end: '2026-10-20T09:00:00Z',
      },
      {
        title: 'Floating',
        start: '2026-10-21T13:00:00Z',
        end: '2026-10-21T14:30:00Z',
      },
    ])
  })

  it('unfolds lines, unescapes text and ignores nested alarms', () => {
    const { events } = parseIcs(
      calendar([
        'UID:a',
        'SUMMARY:Review\\, plan\\; and',
        '  ship',
        'DTSTART:20261019T140000Z',
        'DTEND:20261019T150000Z',
        'BEGIN:VALARM',
        'SUMMARY:Alarm',
        'END:VALARM',
      ]),
      zone,
      now,
    )
    expect(events.map((e) => e.title)).toEqual(['Review, plan; and ship'])
  })

  it('expands weekly rules with BYDAY, COUNT, EXDATE and overrides across DST', () => {
    const { events } = parseIcs(
      calendar(
        [
          'UID:class',
          'SUMMARY:Class',
          'DTSTART;TZID=America/New_York:20261026T100000',
          'DTEND;TZID=America/New_York:20261026T111500',
          'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6',
          'EXDATE;TZID=America/New_York:20261028T100000',
        ],
        [
          'UID:class',
          'SUMMARY:Class (moved)',
          'RECURRENCE-ID;TZID=America/New_York:20261102T100000',
          'DTSTART;TZID=America/New_York:20261102T130000',
          'DTEND;TZID=America/New_York:20261102T141500',
        ],
        [
          'UID:class',
          'STATUS:CANCELLED',
          'RECURRENCE-ID;TZID=America/New_York:20261109T100000',
          'DTSTART;TZID=America/New_York:20261109T100000',
          'DTEND;TZID=America/New_York:20261109T111500',
        ],
      ),
      zone,
      now,
    )
    // Six occurrences: 10/26, 10/28 (excluded), 11/02 (overridden), 11/04, 11/09 (cancelled), 11/11.
    expect(
      events.map((e) => [
        e.title,
        e.start.slice(0, 10),
        localTime(e.start, zone),
      ]),
    ).toEqual([
      ['Class', '2026-10-26', '10:00'],
      ['Class (moved)', '2026-11-02', '13:00'],
      ['Class', '2026-11-04', '10:00'],
      ['Class', '2026-11-11', '10:00'],
    ])
    expect(
      events.every(
        (e) => Date.parse(e.end) - Date.parse(e.start) === 75 * 60000,
      ),
    ).toBe(true)
  })

  it('stops daily rules at UNTIL and open-ended rules at the horizon', () => {
    const daily = parseIcs(
      calendar([
        'UID:d',
        'SUMMARY:Standup',
        'DTSTART:20261019T130000Z',
        'DTEND:20261019T131500Z',
        'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261025T130000Z',
      ]),
      zone,
      now,
    )
    expect(daily.events.map((e) => e.start.slice(0, 10))).toEqual([
      '2026-10-19',
      '2026-10-21',
      '2026-10-23',
      '2026-10-25',
    ])
    const open = parseIcs(
      calendar([
        'UID:w',
        'SUMMARY:Weekly',
        'DTSTART:20261019T130000Z',
        'DTEND:20261019T140000Z',
        'RRULE:FREQ=WEEKLY',
      ]),
      zone,
      now,
    )
    expect(open.events.length).toBeGreaterThan(50)
    expect(open.events.at(-1)!.start < '2027-10-20').toBe(true)
  })

  it('reports what it cannot import instead of guessing', () => {
    const { events, skipped } = parseIcs(
      calendar(
        [
          'UID:1',
          'SUMMARY:Holiday',
          'DTSTART;VALUE=DATE:20261019',
          'DTEND;VALUE=DATE:20261020',
        ],
        [
          'UID:2',
          'SUMMARY:Monthly',
          'DTSTART:20261019T130000Z',
          'DTEND:20261019T140000Z',
          'RRULE:FREQ=MONTHLY',
        ],
        [
          'UID:3',
          'SUMMARY:Outlook',
          'DTSTART;TZID=Eastern Standard Time:20261019T090000',
          'DTEND;TZID=Eastern Standard Time:20261019T100000',
        ],
        [
          'UID:4',
          'SUMMARY:Called off',
          'STATUS:CANCELLED',
          'DTSTART:20261019T130000Z',
          'DTEND:20261019T140000Z',
        ],
        [
          'UID:5',
          'SUMMARY:Backwards',
          'DTSTART:20261019T140000Z',
          'DTEND:20261019T130000Z',
        ],
      ),
      zone,
      now,
    )
    expect(events).toEqual([])
    expect(skipped.map((s) => [s.title, s.reason])).toEqual([
      ['Holiday', 'all_day'],
      ['Monthly', 'unsupported_recurrence'],
      ['Outlook', 'unknown_timezone'],
      ['Called off', 'cancelled'],
      ['Backwards', 'invalid_time'],
    ])
  })

  it('derives stable IDs so re-imports can be detected', () => {
    const text = calendar([
      'UID:a',
      'SUMMARY:A',
      'DTSTART:20261019T140000Z',
      'DTEND:20261019T150000Z',
    ])
    const first = parseIcs(text, zone, now).events[0].id
    expect(parseIcs(text, 'Asia/Shanghai', now).events[0].id).toBe(first)
    expect(first).toMatch(/^ics-[0-9a-f]{16}$/)
  })

  it('rejects text that is not a calendar', () => {
    expect(() => parseIcs('hello', zone, now)).toThrow(DomainError)
  })
})
