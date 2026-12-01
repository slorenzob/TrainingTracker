import { EntityNotFoundError, ValidationError } from './errors'
import { db } from './schema'
import { createFreeSession, createSession, type SessionWithResults } from './sessions'
import type { ActiveSession, Plan, RatingDraft, Session } from './types'
import { nowIso, todayIso } from './utils'

const ID = 'current' as const

export const getActiveSession = (): Promise<ActiveSession | undefined> => db.activeSessions.get(ID)

/** Milliseconds trained so far, counting the current run of the timer. */
export function elapsedMs(
  active: Pick<ActiveSession, 'elapsedMs' | 'runningSince'>,
  now = new Date(),
) {
  const running = active.runningSince ? now.getTime() - Date.parse(active.runningSince) : 0
  return active.elapsedMs + Math.max(0, running)
}

/**
 * Starts a session for the dog, timer running: with the plan, or without one (a free session,
 * whose exercises are added as it goes). Fails if one is in progress.
 */
export async function startActiveSession(dogId: string, planId?: string): Promise<ActiveSession> {
  return db.transaction('rw', [db.activeSessions, db.plans, db.dogs], async () => {
    if (await db.activeSessions.get(ID))
      throw new ValidationError('A session is already in progress')
    if (planId) {
      const plan = await db.plans.get(planId)
      if (!plan) throw new EntityNotFoundError('Plan', planId)
      if (plan.dogId !== dogId) throw new ValidationError('The plan belongs to another dog')
    } else if (!(await db.dogs.get(dogId))) {
      throw new EntityNotFoundError('Dog', dogId)
    }
    const now = nowIso()
    const active: ActiveSession = {
      id: ID,
      dogId,
      ...(planId ? { planId } : { exerciseIds: [] }),
      date: todayIso(),
      startedAt: now,
      elapsedMs: 0,
      runningSince: now,
      ratings: {},
      comment: '',
    }
    await db.activeSessions.add(active)
    return active
  })
}

async function requireActive(): Promise<ActiveSession> {
  const active = await db.activeSessions.get(ID)
  if (!active) throw new EntityNotFoundError('ActiveSession', ID)
  return active
}

/** Rates an exercise: a PlanExercise id, or an Exercise id in a free session. */
export async function setActiveRating(key: string, changes: Partial<RatingDraft>) {
  await db.transaction('rw', [db.activeSessions], async () => {
    const active = await requireActive()
    const current = active.ratings[key] ?? { note: '' }
    await db.activeSessions.update(ID, {
      ratings: { ...active.ratings, [key]: { ...current, ...changes } },
    })
  })
}

async function requireFree(): Promise<ActiveSession & { exerciseIds: string[] }> {
  const active = await requireActive()
  if (active.planId) throw new ValidationError('The session follows a plan')
  return { ...active, exerciseIds: active.exerciseIds ?? [] }
}

/** Free session: appends library exercises, in the given order, skipping those already in it. */
export async function addActiveExercises(exerciseIds: readonly string[]) {
  await db.transaction('rw', [db.activeSessions, db.exercises], async () => {
    const active = await requireFree()
    const found = await db.exercises.bulkGet([...exerciseIds])
    found.forEach((e, i) => {
      if (!e) throw new EntityNotFoundError('Exercise', exerciseIds[i])
    })
    const next = [...new Set([...active.exerciseIds, ...exerciseIds])]
    await db.activeSessions.update(ID, { exerciseIds: next })
  })
}

/** Free session: takes the exercise out, with its rating and note. */
export async function removeActiveExercise(exerciseId: string) {
  await db.transaction('rw', [db.activeSessions], async () => {
    const active = await requireFree()
    const ratings = { ...active.ratings }
    delete ratings[exerciseId]
    await db.activeSessions.update(ID, {
      exerciseIds: active.exerciseIds.filter((id) => id !== exerciseId),
      ratings,
    })
  })
}

export async function setActiveComment(comment: string) {
  await db.activeSessions.update(ID, { comment })
}

export async function pauseActiveSession(now = new Date()) {
  await db.transaction('rw', [db.activeSessions], async () => {
    const active = await requireActive()
    if (!active.runningSince) return
    await db.activeSessions.put({
      ...active,
      elapsedMs: elapsedMs(active, now),
      runningSince: undefined,
    })
  })
}

export async function resumeActiveSession(now = new Date()) {
  await db.transaction('rw', [db.activeSessions], async () => {
    const active = await requireActive()
    if (active.runningSince) return
    await db.activeSessions.update(ID, { runningSince: now.toISOString() })
  })
}

export const discardActiveSession = (): Promise<void> => db.activeSessions.delete(ID)

/**
 * Saves the session (rated exercises only, with the timed duration) and clears the draft.
 * Validation errors from the session repository (e.g. nothing rated) leave the draft intact.
 */
export async function finishActiveSession(now = new Date()): Promise<SessionWithResults> {
  return db.transaction(
    'rw',
    [
      db.activeSessions,
      db.dogs,
      db.exercises,
      db.plans,
      db.planExercises,
      db.sessions,
      db.sessionResults,
    ],
    async () => {
      const active = await requireActive()
      const keyField = active.planId ? 'planExerciseId' : 'exerciseId'
      // A free session only keeps ratings of exercises still in it.
      const inSession = active.planId ? undefined : new Set(active.exerciseIds ?? [])
      const results = Object.entries(active.ratings).flatMap(([key, r]) =>
        r.stars === undefined || (inSession && !inSession.has(key))
          ? []
          : [{ [keyField]: key, stars: r.stars, note: r.note }],
      )
      if (results.length === 0) throw new ValidationError('Rate at least one exercise')
      const input = {
        date: active.date,
        comment: active.comment,
        results,
        durationSeconds: elapsedMs(active, now) / 1000,
      }
      const session = active.planId
        ? await createSession(active.planId, input)
        : await createFreeSession(active.dogId, input)
      await db.activeSessions.delete(ID)
      return session
    },
  )
}

/**
 * Plan preselected when starting a session: the active plan of the dog's most recent
 * session, or else its newest active plan.
 */
export function pickDefaultPlan(
  activePlans: readonly Plan[],
  dogSessions: readonly Pick<Session, 'planId' | 'date' | 'createdAt'>[],
): Plan | undefined {
  const activeIds = new Set(activePlans.map((p) => p.id))
  const lastUsed = [...dogSessions]
    .filter((s) => s.planId !== undefined && activeIds.has(s.planId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0]
  if (lastUsed) return activePlans.find((p) => p.id === lastUsed.planId)
  return [...activePlans].sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
}

/** Choice in the start wizard meaning "no plan": a free session. */
export const FREE_SESSION = 'free'

/**
 * Active plans of a dog (newest first) and the choice to preselect: a free session when
 * that is what the dog did last or it has no active plan, else the default plan. `lastUsed`
 * says whether the dog has trained that way before.
 */
export async function getPlanChoices(dogId: string) {
  const [plans, sessions] = await Promise.all([
    db.plans.where('dogId').equals(dogId).toArray(),
    db.sessions.where('dogId').equals(dogId).toArray(),
  ])
  const active = plans
    .filter((p) => p.status === 'active')
    .sort((a, b) => b.startDate.localeCompare(a.startDate))
  const last = [...sessions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
  )[0]
  const defaultPlanId = last && !last.planId ? undefined : pickDefaultPlan(active, sessions)?.id
  const defaultChoice = defaultPlanId ?? FREE_SESSION
  // Only "last used" when the dog really trained that way, not when it is just the fallback.
  const lastUsed = sessions.some((s) => (s.planId ?? FREE_SESSION) === defaultChoice)
  return { plans: active, defaultChoice, lastUsed }
}
