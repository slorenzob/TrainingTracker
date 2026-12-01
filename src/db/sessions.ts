import { EntityNotFoundError, ValidationError } from './errors'
import { db } from './schema'
import type { Session, SessionResult, Stars } from './types'
import { newId, nowIso } from './utils'

/** One rating: of a plan exercise in a plan session, of a library exercise in a free one. */
export interface SessionResultInput {
  planExerciseId?: string
  exerciseId?: string
  stars: number
  note?: string
}

export interface SessionInput {
  date: string
  comment: string
  results: SessionResultInput[]
  /**
   * Time trained. On create, a number stores it and null/undefined leaves it out. On
   * update, undefined keeps the stored value and null removes it.
   */
  durationSeconds?: number | null
}

export interface SessionWithResults extends Session {
  results: SessionResult[]
}

const isStars = (n: number): n is Stars => Number.isInteger(n) && n >= 1 && n <= 5

/** Validated duration in whole seconds, or undefined when there is none. */
function normalizeDuration(seconds: number | null | undefined): number | undefined {
  if (seconds === null || seconds === undefined) return undefined
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new ValidationError(`Invalid duration: ${seconds}`)
  }
  return Math.round(seconds)
}

function checkedRating(input: SessionResultInput): Pick<SessionResult, 'stars' | 'note'> {
  if (!isStars(input.stars)) throw new ValidationError(`Stars must be 1–5, got ${input.stars}`)
  const note = input.note?.trim()
  return { stars: input.stars, ...(note ? { note } : {}) }
}

/** Validates the results against the plan and resolves each one's exercise id. */
async function buildPlanResults(
  planId: string,
  sessionId: string,
  inputs: readonly SessionResultInput[],
): Promise<SessionResult[]> {
  const planExercises = await db.planExercises.where('planId').equals(planId).toArray()
  const byId = new Map(planExercises.map((pe) => [pe.id, pe]))
  const seen = new Set<string>()
  return inputs.map((input) => {
    const pe = input.planExerciseId ? byId.get(input.planExerciseId) : undefined
    if (!pe)
      throw new ValidationError(`Exercise does not belong to the plan: ${input.planExerciseId}`)
    if (seen.has(pe.id)) throw new ValidationError(`Exercise rated twice: ${pe.id}`)
    seen.add(pe.id)
    return {
      id: newId(),
      sessionId,
      planExerciseId: pe.id,
      exerciseId: pe.exerciseId,
      ...checkedRating(input),
    }
  })
}

/** Validates the results of a free session: each one a different exercise of the library. */
async function buildFreeResults(
  sessionId: string,
  inputs: readonly SessionResultInput[],
): Promise<SessionResult[]> {
  const ids = inputs.map((input) => input.exerciseId ?? '')
  const found = await db.exercises.bulkGet(ids)
  const seen = new Set<string>()
  return inputs.map((input, i) => {
    const exercise = found[i]
    if (!exercise) throw new EntityNotFoundError('Exercise', ids[i])
    if (seen.has(exercise.id)) throw new ValidationError(`Exercise rated twice: ${exercise.id}`)
    seen.add(exercise.id)
    return { id: newId(), sessionId, exerciseId: exercise.id, ...checkedRating(input) }
  })
}

const buildResults = (
  planId: string | undefined,
  sessionId: string,
  inputs: readonly SessionResultInput[],
) => (planId ? buildPlanResults(planId, sessionId, inputs) : buildFreeResults(sessionId, inputs))

const tables = () => [
  db.dogs,
  db.exercises,
  db.plans,
  db.planExercises,
  db.sessions,
  db.sessionResults,
]

async function addSession(
  planId: string | undefined,
  dogId: string,
  input: SessionInput,
): Promise<SessionWithResults> {
  const durationSeconds = normalizeDuration(input.durationSeconds)
  const session: Session = {
    id: newId(),
    ...(planId ? { planId } : {}),
    dogId,
    date: input.date,
    comment: input.comment.trim(),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    createdAt: nowIso(),
  }
  const results = await buildResults(planId, session.id, input.results)
  await db.sessions.add(session)
  await db.sessionResults.bulkAdd(results)
  return { ...session, results }
}

/** Records a session of the plan; results name plan exercises (`planExerciseId`). */
export async function createSession(
  planId: string,
  input: SessionInput,
): Promise<SessionWithResults> {
  return db.transaction('rw', tables(), async () => {
    const plan = await db.plans.get(planId)
    if (!plan) throw new EntityNotFoundError('Plan', planId)
    return addSession(planId, plan.dogId, input)
  })
}

/** Records a free session for the dog; results name library exercises (`exerciseId`). */
export async function createFreeSession(
  dogId: string,
  input: SessionInput,
): Promise<SessionWithResults> {
  return db.transaction('rw', tables(), async () => {
    if (!(await db.dogs.get(dogId))) throw new EntityNotFoundError('Dog', dogId)
    return addSession(undefined, dogId, input)
  })
}

/** Replaces the session's date, comment and full set of results. */
export async function updateSession(id: string, input: SessionInput): Promise<SessionWithResults> {
  return db.transaction('rw', tables(), async () => {
    const current = await db.sessions.get(id)
    if (!current) throw new EntityNotFoundError('Session', id)
    const session: Session = { ...current, date: input.date, comment: input.comment.trim() }
    if (input.durationSeconds !== undefined) {
      const duration = normalizeDuration(input.durationSeconds)
      if (duration === undefined) delete session.durationSeconds
      else session.durationSeconds = duration
    }
    const results = await buildResults(current.planId, id, input.results)
    await db.sessions.put(session)
    await db.sessionResults.where('sessionId').equals(id).delete()
    await db.sessionResults.bulkAdd(results)
    return { ...session, results }
  })
}

export async function getSession(id: string): Promise<SessionWithResults | undefined> {
  const session = await db.sessions.get(id)
  if (!session) return undefined
  const results = await db.sessionResults.where('sessionId').equals(id).toArray()
  return { ...session, results }
}

/** Sessions of a plan, newest first. */
export const listSessionsForPlan = async (planId: string): Promise<Session[]> =>
  (
    await db.sessions.where('[planId+date]').between([planId, ''], [planId, '￿']).toArray()
  ).reverse()

export interface SessionSummary extends Session {
  ratedCount: number
  /** Mean stars of the rated exercises, or undefined if none were rated. */
  average?: number
}

export const averageStars = (results: readonly Pick<SessionResult, 'stars'>[]) =>
  results.length ? results.reduce((sum, r) => sum + r.stars, 0) / results.length : undefined

async function summarize(sessions: Session[]): Promise<SessionSummary[]> {
  const results = await db.sessionResults
    .where('sessionId')
    .anyOf(sessions.map((s) => s.id))
    .toArray()
  const bySession = new Map<string, SessionResult[]>()
  for (const r of results) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r])
  return sessions.map((session) => {
    const own = bySession.get(session.id) ?? []
    return { ...session, ratedCount: own.length, average: averageStars(own) }
  })
}

/** Sessions of a plan, newest first, with how many exercises were rated and their mean. */
export const listSessionSummaries = async (planId: string): Promise<SessionSummary[]> =>
  summarize(await listSessionsForPlan(planId))

/** Free sessions of a dog, newest first, with how many exercises were rated and their mean. */
export async function listFreeSessionSummaries(dogId: string): Promise<SessionSummary[]> {
  const sessions = (await db.sessions.where('dogId').equals(dogId).toArray())
    .filter((s) => !s.planId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  return summarize(sessions)
}

export async function deleteSession(id: string): Promise<void> {
  await db.transaction('rw', [db.sessions, db.sessionResults], async () => {
    if (!(await db.sessions.get(id))) throw new EntityNotFoundError('Session', id)
    await db.sessionResults.where('sessionId').equals(id).delete()
    await db.sessions.delete(id)
  })
}
