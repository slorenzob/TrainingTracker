import { beforeEach, describe, expect, it } from 'vitest'
import { makeDog, makeExercise } from '../test/factories'
import { ValidationError } from './errors'
import { createPlan, getPlanExercises, type PlanExerciseWithDetails } from './plans'
import { db } from './schema'
import {
  createFreeSession,
  createSession,
  deleteSession,
  getSession,
  listFreeSessionSummaries,
  listSessionSummaries,
  listSessionsForPlan,
  updateSession,
} from './sessions'
import type { Plan } from './types'

let plan: Plan
let sit: PlanExerciseWithDetails
let stay: PlanExerciseWithDetails

beforeEach(async () => {
  const dog = await makeDog()
  const a = await makeExercise('Sentado')
  const b = await makeExercise('Quieto')
  plan = await createPlan(dog.id, { name: 'P', startDate: '2026-10-01' }, [a.id, b.id])
  ;[sit, stay] = await getPlanExercises(plan.id)
})

describe('sessions', () => {
  it('stores only the practised exercises, with stars and notes', async () => {
    const session = await createSession(plan.id, {
      date: '2026-10-05',
      comment: ' Muy bien ',
      results: [{ planExerciseId: sit.id, stars: 4, note: ' Con distracciones ' }],
    })
    expect(session).toMatchObject({ dogId: plan.dogId, comment: 'Muy bien' })
    expect(session.results).toEqual([
      expect.objectContaining({
        planExerciseId: sit.id,
        exerciseId: sit.exerciseId,
        stars: 4,
        note: 'Con distracciones',
      }),
    ])
    expect(await getSession(session.id)).toEqual(session)
  })

  it.each([0, 6, 3.5])('rejects %s stars', async (stars) => {
    await expect(
      createSession(plan.id, {
        date: '2026-10-05',
        comment: '',
        results: [{ planExerciseId: sit.id, stars }],
      }),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(await db.sessions.count()).toBe(0)
  })

  it('rejects exercises from another plan and duplicate ratings', async () => {
    const otherPlan = await createPlan(plan.dogId, { name: 'Otro', startDate: '2026-10-01' }, [
      sit.exerciseId,
    ])
    const [foreign] = await getPlanExercises(otherPlan.id)
    await expect(
      createSession(plan.id, {
        date: '2026-10-05',
        comment: '',
        results: [{ planExerciseId: foreign.id, stars: 3 }],
      }),
    ).rejects.toBeInstanceOf(ValidationError)
    await expect(
      createSession(plan.id, {
        date: '2026-10-05',
        comment: '',
        results: [
          { planExerciseId: sit.id, stars: 3 },
          { planExerciseId: sit.id, stars: 4 },
        ],
      }),
    ).rejects.toBeInstanceOf(ValidationError)
  })

  it('replaces results on update', async () => {
    const session = await createSession(plan.id, {
      date: '2026-10-05',
      comment: '',
      results: [{ planExerciseId: sit.id, stars: 2 }],
    })
    await updateSession(session.id, {
      date: '2026-10-06',
      comment: 'Corregido',
      results: [{ planExerciseId: stay.id, stars: 5 }],
    })
    const updated = await getSession(session.id)
    expect(updated).toMatchObject({ date: '2026-10-06', comment: 'Corregido' })
    expect(updated?.results.map((r) => [r.planExerciseId, r.stars])).toEqual([[stay.id, 5]])
  })

  it('lists a plan’s sessions newest first and deletes them', async () => {
    const make = (date: string) => createSession(plan.id, { date, comment: date, results: [] })
    await make('2026-10-03')
    const latest = await make('2026-10-09')
    await make('2026-10-01')
    expect((await listSessionsForPlan(plan.id)).map((s) => s.date)).toEqual([
      '2026-10-09',
      '2026-10-03',
      '2026-10-01',
    ])
    await deleteSession(latest.id)
    expect(await listSessionsForPlan(plan.id)).toHaveLength(2)
  })

  it('summarizes sessions with rated count and average stars', async () => {
    await createSession(plan.id, {
      date: '2026-10-05',
      comment: '',
      results: [
        { planExerciseId: sit.id, stars: 4 },
        { planExerciseId: stay.id, stars: 3 },
      ],
    })
    await createSession(plan.id, { date: '2026-10-07', comment: 'Sin puntuar', results: [] })

    const summaries = await listSessionSummaries(plan.id)

    expect(summaries.map((s) => [s.date, s.ratedCount, s.average])).toEqual([
      ['2026-10-07', 0, undefined],
      ['2026-10-05', 2, 3.5],
    ])
  })

  it('stores an optional duration and lets an edit keep, change or clear it', async () => {
    const base = {
      date: '2026-10-05',
      comment: '',
      results: [{ planExerciseId: sit.id, stars: 3 }],
    }
    const session = await createSession(plan.id, { ...base, durationSeconds: 1499.6 })
    expect(session.durationSeconds).toBe(1500)
    expect(
      (await createSession(plan.id, { ...base, durationSeconds: null })).durationSeconds,
    ).toBeUndefined()

    await updateSession(session.id, base)
    expect((await getSession(session.id))?.durationSeconds).toBe(1500)

    await updateSession(session.id, { ...base, durationSeconds: 600 })
    expect((await getSession(session.id))?.durationSeconds).toBe(600)

    await updateSession(session.id, { ...base, durationSeconds: null })
    expect(await getSession(session.id)).not.toHaveProperty('durationSeconds')
  })

  it.each([-1, Number.NaN])('rejects a %s duration', async (durationSeconds) => {
    await expect(
      createSession(plan.id, { date: '2026-10-05', comment: '', results: [], durationSeconds }),
    ).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('free sessions', () => {
  it('rate library exercises directly and are listed apart from plan sessions', async () => {
    const free = await createFreeSession(plan.dogId, {
      date: '2026-10-06',
      comment: '',
      results: [
        { exerciseId: sit.exerciseId, stars: 4 },
        { exerciseId: stay.exerciseId, stars: 2, note: ' Corto ' },
      ],
      durationSeconds: 600,
    })
    expect(free.planId).toBeUndefined()
    expect(free.results).toEqual([
      expect.objectContaining({ exerciseId: sit.exerciseId, stars: 4 }),
      expect.objectContaining({ exerciseId: stay.exerciseId, stars: 2, note: 'Corto' }),
    ])
    expect(free.results.every((r) => r.planExerciseId === undefined)).toBe(true)

    expect(await listSessionsForPlan(plan.id)).toEqual([])
    expect(await listFreeSessionSummaries(plan.dogId)).toEqual([
      expect.objectContaining({ id: free.id, ratedCount: 2, average: 3 }),
    ])
  })

  it('reject unknown dogs, unknown exercises and repeated ones', async () => {
    const input = (exerciseIds: string[]) => ({
      date: '2026-10-06',
      comment: '',
      results: exerciseIds.map((exerciseId) => ({ exerciseId, stars: 3 })),
    })
    await expect(createFreeSession('missing', input([sit.exerciseId]))).rejects.toThrow()
    await expect(createFreeSession(plan.dogId, input(['missing']))).rejects.toThrow()
    await expect(
      createFreeSession(plan.dogId, input([sit.exerciseId, sit.exerciseId])),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(await db.sessions.count()).toBe(0)
  })

  it('are edited with library exercises, including new ones', async () => {
    const free = await createFreeSession(plan.dogId, {
      date: '2026-10-06',
      comment: '',
      results: [{ exerciseId: sit.exerciseId, stars: 4 }],
    })
    const updated = await updateSession(free.id, {
      date: '2026-10-07',
      comment: 'Editada',
      results: [
        { exerciseId: sit.exerciseId, stars: 5 },
        { exerciseId: stay.exerciseId, stars: 1 },
      ],
    })
    expect(updated).toMatchObject({ date: '2026-10-07', comment: 'Editada' })
    expect((await getSession(free.id))?.results).toHaveLength(2)
  })
})
