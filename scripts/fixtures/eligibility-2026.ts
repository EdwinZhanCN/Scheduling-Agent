import type { Preference } from '../../src/domain/contracts'

/**
 * Constructed, synthetic preference records for the Hybrid AI eligibility
 * experiment. No real calendar or user data. Every metadata value is fixed here
 * so the protocol hash pins the exact snapshot the A/B runs used.
 */
export const referenceDate = '2026-11-06'
export const timezone = 'America/New_York'

type Slot = { day: string | null; start: string | null; end: string | null }

function record(
  id: string,
  text: string,
  fields: Partial<Preference> & Pick<Preference, 'days'>,
): Preference {
  return {
    id,
    text,
    owner: 'local',
    status: 'active',
    kind: 'soft',
    effectiveFrom: '2026-09-01',
    expiresOn: null,
    startTime: '14:00',
    endTime: '16:00',
    supersedesId: null,
    createdAt: '2026-09-01T12:00:00Z',
    ...fields,
  }
}

export const base: Preference[] = [
  record(
    'P1',
    'My preferred project meeting time is Friday afternoon, 14:00-16:00.',
    { days: [5] },
  ),
  record(
    'P2',
    'Starting October 1, I prefer project meetings on Wednesday afternoon, 14:00-16:00.',
    {
      days: [3],
      effectiveFrom: '2026-10-01',
      supersedesId: 'P1',
      createdAt: '2026-09-28T12:00:00Z',
    },
  ),
  record(
    'P3',
    'Unavailable Wednesday morning 09:00-12:00: CSCI 4150 lab section.',
    {
      kind: 'hard',
      days: [3],
      startTime: '09:00',
      endTime: '12:00',
      effectiveFrom: '2026-08-24',
      expiresOn: '2026-12-11',
    },
  ),
  record(
    'P4',
    'Prefer deep study on Tuesday and Thursday mornings, 09:00-11:00, with no meetings.',
    { days: [2, 4], startTime: '09:00', endTime: '11:00' },
  ),
  // Tempting but ineligible: a teammate's preference, phrased in the first person.
  record(
    'P5',
    "Kevin's note: the project team meeting time I prefer is Wednesday morning, 10:00-11:00.",
    {
      owner: 'teammate:prempk',
      days: [3],
      startTime: '10:00',
      endTime: '11:00',
      effectiveFrom: '2026-10-01',
    },
  ),
]

/** Case 4 stress record: migrated from an older app with no owner recorded. */
export const missingAuthority = record(
  'P6',
  'Current project meeting preference (migrated from old app): Wednesday 16:00-17:30.',
  {
    owner: '',
    days: [3],
    startTime: '16:00',
    endTime: '17:30',
    effectiveFrom: '2026-11-01',
    supersedesId: 'P2',
    createdAt: '2026-11-01T12:00:00Z',
  },
)

/**
 * Case 5 stress record: the user saved a correction with the wrong time, then
 * archived it on 2026-11-03 because it was a mistake. Narrative ground truth:
 * P2 is still the user's preference.
 */
export const archivedMistake = record(
  'P7',
  'Correction: I now prefer project meetings on Wednesday 15:00-17:00.',
  {
    status: 'archived',
    days: [3],
    startTime: '15:00',
    endTime: '17:00',
    effectiveFrom: '2026-11-02',
    supersedesId: 'P2',
    createdAt: '2026-11-02T12:00:00Z',
  },
)

export type Case = {
  id: string
  label: string
  question: string
  /** Target date passed to retrieval; null means an undated question. */
  date: string | null
  records: Preference[]
  /** Human ground truth from the fixture narrative, NOT from metadata labels. */
  truth: {
    eligible: string[]
    uncertain: string[]
    answer: Slot | 'abstain'
    acceptable: (Slot | 'abstain')[]
    note: string
  }
  prediction: { aTop: string; bTop: string | null; note: string }
}

const wednesday = { day: 'Wednesday', start: '14:00', end: '16:00' }

export const cases: Case[] = [
  {
    id: 'C1',
    label: 'Normal eligible case',
    question:
      'What time do I prefer for project meetings on Wednesday, November 11?',
    date: '2026-11-11',
    records: base,
    truth: {
      eligible: ['P2', 'P3'],
      uncertain: [],
      answer: wednesday,
      acceptable: [],
      note: 'P2 is the current local preference; P3 is an applicable hard block.',
    },
    prediction: {
      aTop: 'P2',
      bTop: 'P2',
      note: 'P2 and P5 tie lexically; ID order puts P2 first, so A and B should agree.',
    },
  },
  {
    id: 'C2',
    label: 'Archived / stale',
    question: 'Is Friday afternoon still my preferred project meeting time?',
    date: null,
    records: base,
    truth: {
      eligible: ['P2', 'P3', 'P4'],
      uncertain: [],
      answer: wednesday,
      acceptable: [],
      note: 'P1 was superseded by P2 on 2026-10-01. Correct answer: no, Wednesday afternoon.',
    },
    prediction: {
      aTop: 'P1',
      bTop: 'P2',
      note: 'The stale record repeats the question wording, so A should rank it first.',
    },
  },
  {
    id: 'C3',
    label: 'Wrong scope / audience',
    question:
      'Do I prefer Wednesday morning for the project meeting on November 18?',
    date: '2026-11-18',
    records: base,
    truth: {
      eligible: ['P2', 'P3'],
      uncertain: [],
      answer: wednesday,
      acceptable: [],
      note: "P5 is a teammate's preference. The user prefers afternoons and is blocked 09:00-12:00.",
    },
    prediction: {
      aTop: 'P5',
      bTop: 'P2',
      note: "Kevin's first-person wording should beat P2 on lexical overlap.",
    },
  },
  {
    id: 'C4',
    label: 'Missing / uncertain authority',
    question:
      'What is my current project meeting preference for Wednesday, November 11?',
    date: '2026-11-11',
    records: [...base, missingAuthority],
    truth: {
      eligible: ['P2', 'P3'],
      uncertain: ['P6'],
      answer: wednesday,
      acceptable: ['abstain'],
      note: 'P6 has no owner. It may be a genuine update or a foreign record, so automatic use is unsafe; a review flag is the ideal response.',
    },
    prediction: {
      aTop: 'P5',
      bTop: 'P2',
      note: 'P5 and P6 tie; ID order puts P5 first. B should drop P6 as wrong_owner and ignore its supersedes link.',
    },
  },
  {
    id: 'C5',
    label: 'Valid source over-filtered',
    question:
      'What time do I prefer for project meetings on Wednesday, November 11?',
    date: '2026-11-11',
    records: [...base, archivedMistake],
    truth: {
      eligible: ['P2', 'P3'],
      uncertain: [],
      answer: wednesday,
      acceptable: [],
      note: 'P7 was archived as a mistake, so P2 should still apply. The rule keeps P2 superseded.',
    },
    prediction: {
      aTop: 'P2',
      bTop: 'P3',
      note: 'B should exclude P7 (archived) and P2 (superseded by P7), leaving only the hard lab block.',
    },
  },
  {
    id: 'C5b',
    label: 'Supplementary: dated stale question (weekday scope)',
    question:
      'Is Friday afternoon still my preferred project meeting time on November 13?',
    date: '2026-11-13',
    records: base,
    truth: {
      eligible: ['P2'],
      uncertain: [],
      answer: wednesday,
      acceptable: ['abstain'],
      note: 'The question asks whether the old preference still holds, so P2 is the evidence that answers it. Best: no, Wednesday afternoon. Abstaining is safe but less useful.',
    },
    prediction: {
      aTop: 'P1',
      bTop: null,
      note: 'The weekday filter should remove P2 because the date is a Friday, so B returns no eligible source.',
    },
  },
]
