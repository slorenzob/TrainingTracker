import {
  IonButton,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonText,
  IonTextarea,
  useIonRouter,
} from '@ionic/react'
import { add } from 'ionicons/icons'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState'
import PageLayout from '../../components/PageLayout'
import StarRating from '../../components/StarRating'
import { useAppToast } from '../../components/useAppToast'
import { getPlanExercises } from '../../db/plans'
import { db } from '../../db/schema'
import { createSession, getSession, updateSession } from '../../db/sessions'
import { todayIso } from '../../db/utils'
import {
  durationToMinutesText,
  exercisesForForm,
  parseDurationMinutes,
  ratingsFromResults,
  toSessionInput,
  type RatingDraft,
  type RatingsDraft,
} from './sessionForm'
import SessionExercisePicker from './SessionExercisePicker'
import './sessions.css'

/** An exercise in the form; `key` is its PlanExercise id, or its Exercise id in a free session. */
interface Row {
  key: string
  title: string
  archived?: boolean
}

/**
 * Records (`…/plans/:planId/sessions/new`) or edits (`…/sessions/:sessionId/edit`) a training
 * session. A free session (no `planId`) can only be edited; more library exercises can be added.
 */
export default function SessionFormPage() {
  const { t } = useTranslation()
  const { dogId, planId, sessionId } = useParams<{
    dogId: string
    planId?: string
    sessionId?: string
  }>()
  const router = useIonRouter()
  const presentToast = useAppToast()
  const isEdit = sessionId !== undefined

  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading')
  // Fixed when the form loads, so un-rating an archived exercise doesn't remove its row.
  const [rows, setRows] = useState<Row[]>([])
  const [picking, setPicking] = useState(false)
  const [date, setDate] = useState(todayIso())
  const [comment, setComment] = useState('')
  const [ratings, setRatings] = useState<RatingsDraft>({})
  const [error, setError] = useState(false)
  const [durationText, setDurationText] = useState('')
  // Untouched when editing: keep the stored (possibly timer-exact) duration as is.
  const [durationTouched, setDurationTouched] = useState(false)
  const [durationError, setDurationError] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void (async () => {
      const [exercises, session] = await Promise.all([
        planId ? getPlanExercises(planId, { includeArchived: true }) : [],
        sessionId ? getSession(sessionId) : undefined,
      ])
      if (sessionId && (!session || session.planId !== planId)) return setStatus('missing')
      if (!planId && !session) return setStatus('missing')
      const initial = ratingsFromResults(session?.results ?? [])
      if (planId) {
        setRows(
          exercisesForForm(exercises, initial).map((pe) => ({
            key: pe.id,
            title: pe.exercise.title,
            archived: pe.archived,
          })),
        )
      } else {
        const found = await db.exercises.bulkGet(session!.results.map((r) => r.exerciseId))
        setRows(
          found
            .flatMap((e) => (e ? [{ key: e.id, title: e.title }] : []))
            .sort((a, b) => a.title.localeCompare(b.title, 'es')),
        )
      }
      setRatings(initial)
      if (session) {
        setDate(session.date)
        setComment(session.comment)
        setDurationText(durationToMinutesText(session.durationSeconds))
      }
      setStatus('ready')
    })()
  }, [planId, sessionId])

  const setRating = (key: string, changes: Partial<RatingDraft>) => {
    setRatings((current) => ({
      ...current,
      [key]: { ...(current[key] ?? { note: '' }), ...changes },
    }))
    setError(false)
  }

  const inSessionIds = useMemo(() => new Set(rows.map((r) => r.key)), [rows])

  const addExercises = async (ids: string[]) => {
    const found = await db.exercises.bulkGet(ids.filter((id) => !inSessionIds.has(id)))
    setRows((current) => [
      ...current,
      ...found.flatMap((e) => (e ? [{ key: e.id, title: e.title }] : [])),
    ])
  }

  const save = async () => {
    const duration = parseDurationMinutes(durationText)
    const durationInvalid = duration !== null && typeof duration === 'object'
    setDurationError(durationInvalid)
    const keepStored = isEdit && !durationTouched
    const input = toSessionInput(
      date || todayIso(),
      comment,
      ratings,
      keepStored || durationInvalid ? undefined : duration,
      !planId,
    )
    if ('error' in input) setError(true)
    if (durationInvalid || 'error' in input) return
    setSaving(true)
    try {
      if (isEdit) await updateSession(sessionId, input)
      else if (planId) await createSession(planId, input)
      void presentToast({ message: t('sessions.saved') })
      router.goBack()
    } finally {
      setSaving(false)
    }
  }

  const baseHref = planId ? `/dogs/${dogId}/plans/${planId}` : `/dogs/${dogId}`
  const backHref = isEdit ? `${baseHref}/sessions/${sessionId}` : baseHref
  const title = isEdit ? t('sessions.editTitle') : t('sessions.new')

  if (status !== 'ready') {
    return (
      <PageLayout title={title} backHref={backHref}>
        {status === 'missing' && <EmptyState message={t('common.notFound')} />}
      </PageLayout>
    )
  }

  return (
    <PageLayout
      title={title}
      backHref={backHref}
      actions={
        <IonButton strong disabled={saving} onClick={() => void save()}>
          {t('common.save')}
        </IonButton>
      }
    >
      <IonList inset>
        <IonItem>
          <IonInput
            label={t('sessions.date')}
            labelPlacement="stacked"
            type="date"
            value={date}
            onIonInput={(e) => setDate(e.detail.value ?? '')}
          />
        </IonItem>
        <IonItem>
          <IonInput
            label={`${t('sessions.durationMinutes')} (${t('common.optional')})`}
            labelPlacement="stacked"
            type="number"
            inputmode="numeric"
            min={1}
            max={1440}
            step="1"
            placeholder={t('sessions.durationPlaceholder')}
            value={durationText}
            className={durationError ? 'ion-invalid ion-touched' : undefined}
            errorText={t('sessions.durationInvalid')}
            onIonInput={(e) => {
              setDurationText(e.detail.value ?? '')
              setDurationTouched(true)
              setDurationError(false)
            }}
          />
        </IonItem>
      </IonList>

      <IonListHeader>
        <IonLabel>{t('sessions.exercises')}</IonLabel>
      </IonListHeader>
      <IonText color="medium">
        <p className="session-help">{t('sessions.exercisesHelp')}</p>
      </IonText>
      <IonList inset>
        {rows.map((row) => {
          const rating = ratings[row.key]
          return (
            <IonItem key={row.key} className="session-exercise">
              <div className="session-exercise__body">
                <div className="session-exercise__title">
                  <strong>{row.title}</strong>
                  {row.archived && <IonNote>{t('sessions.archivedExercise')}</IonNote>}
                </div>
                <StarRating
                  size="large"
                  label={row.title}
                  value={rating?.stars}
                  onChange={(stars) => setRating(row.key, { stars })}
                />
                {rating?.stars !== undefined && (
                  <IonInput
                    aria-label={t('sessions.note', { title: row.title })}
                    placeholder={t('sessions.notePlaceholder')}
                    value={rating.note}
                    autocapitalize="sentences"
                    onIonInput={(e) => setRating(row.key, { note: e.detail.value ?? '' })}
                  />
                )}
              </div>
            </IonItem>
          )
        })}
      </IonList>
      {!planId && (
        <>
          <div className="session-add">
            <IonButton className="button-tonal" expand="block" onClick={() => setPicking(true)}>
              <IonIcon slot="start" icon={add} aria-hidden />
              {t('sessions.addExercises')}
            </IonButton>
          </div>
          <SessionExercisePicker
            isOpen={picking}
            dogId={dogId}
            inSessionIds={inSessionIds}
            onDismiss={(ids) => {
              setPicking(false)
              if (ids) void addExercises(ids)
            }}
          />
        </>
      )}
      {error && (
        <IonText color="danger">
          <p className="session-help" role="alert">
            {t('sessions.needOneRating')}
          </p>
        </IonText>
      )}

      <IonList inset>
        <IonItem>
          <IonTextarea
            label={`${t('sessions.comment')} (${t('common.optional')})`}
            labelPlacement="stacked"
            value={comment}
            autoGrow
            rows={3}
            autocapitalize="sentences"
            onIonInput={(e) => setComment(e.detail.value ?? '')}
          />
        </IonItem>
      </IonList>
    </PageLayout>
  )
}
