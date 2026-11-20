import { describe, expect, it } from 'vitest'
import type { Preference } from './contracts'
import { rankByRelevance, retrievePreferences } from './retrieval'

function pref(id: string, text: string, overrides: Partial<Preference> = {}) {
  return {
    id,
    text,
    owner: 'local',
    status: 'active',
    kind: 'soft',
    effectiveFrom: '2026-01-01',
    expiresOn: null,
    days: [1, 2, 3, 4, 5],
    startTime: '14:00',
    endTime: '16:00',
    supersedesId: null,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } satisfies Preference
}

describe('relevance ranking shared by baseline and eligibility retrieval', () => {
  const records = [
    pref('b', 'prefer project meetings wednesday afternoon'),
    pref('a', 'prefer project meetings', { owner: 'someone-else' }),
    pref('c', 'lab'),
    pref('d', 'prefer project meetings friday', { status: 'archived' }),
  ]
  const query = 'when do I prefer project meetings on wednesday'

  it('breaks score ties by ID', () => {
    expect(
      rankByRelevance(records, query).map(({ record }) => record.id),
    ).toEqual(['b', 'a', 'd', 'c'])
  })

  it('filters without reordering the baseline ranking', () => {
    const baseline = rankByRelevance(records, query).map(({ record }) => record)
    const filtered = retrievePreferences(records, '2026-11-11', query)
    const eligible = new Set(filtered.eligible.map((p) => p.id))
    expect(filtered.eligible).toEqual(
      baseline.filter((p) => eligible.has(p.id)),
    )
    expect(filtered.excluded.map((e) => [e.id, e.reason])).toEqual([
      ['a', 'wrong_owner'],
      ['d', 'archived'],
    ])
  })
})
