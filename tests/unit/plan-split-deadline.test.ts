import { expect, it } from 'vitest'
import { splitDeadline } from '../../shared/plan-split'

it('starts at the later of publication and creation and pauses on Shanghai off days', () => {
  const monday = new Date('2026-11-23T02:00:00Z')
  const tuesday = new Date('2026-11-24T02:00:00Z')
  expect(splitDeadline(null, monday, [])).toBeNull()
  expect(splitDeadline(monday, monday, [])?.toISOString()).toBe('2026-11-26T02:00:00.000Z')
  expect(splitDeadline(monday, tuesday, ['2026-11-25'])?.toISOString()).toBe('2026-11-28T02:00:00.000Z')
  expect(splitDeadline(monday, monday, ['2026-11-24', '2026-11-23'])?.toISOString()).toBe('2026-11-27T16:00:00.000Z')
})
