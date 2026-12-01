import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonText,
  useIonAlert,
  useIonRouter,
} from '@ionic/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { createOutline, trashOutline } from 'ionicons/icons'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState'
import PageLayout from '../../components/PageLayout'
import StarRating from '../../components/StarRating'
import { getPlanExercises } from '../../db/plans'
import { db } from '../../db/schema'
import { deleteSession, getSession } from '../../db/sessions'
import { formatDate, formatDuration } from '../../i18n/format'
import './sessions.css'

/** Rated exercises of the session and, for a plan session, the plan's ones not practised. */
async function loadSession(planId: string | undefined, sessionId: string) {
  const session = await getSession(sessionId)
  if (!session || session.planId !== planId) return null
  if (!planId) {
    // Free session: what was rated, alphabetically (there is no plan order).
    const exercises = await db.exercises.bulkGet(session.results.map((r) => r.exerciseId))
    const rated = session.results
      .map((result, i) => ({ key: result.id, title: exercises[i]?.title ?? '', result }))
      .sort((a, b) => a.title.localeCompare(b.title, 'es'))
    return { session, rated, notDone: [] }
  }
  const planExercises = await getPlanExercises(planId, { includeArchived: true })
  const byPlanExercise = new Map(session.results.map((r) => [r.planExerciseId, r]))
  // Plan order; exercises that weren't practised are listed after the rated ones.
  const rated = planExercises.flatMap((pe) => {
    const result = byPlanExercise.get(pe.id)
    return result ? [{ key: pe.id, title: pe.exercise.title, result }] : []
  })
  const notDone = planExercises
    .filter((pe) => !pe.archived && !byPlanExercise.has(pe.id))
    .map((pe) => ({ key: pe.id, title: pe.exercise.title }))
  return { session, rated, notDone }
}

export default function SessionDetailPage() {
  const { t } = useTranslation()
  const { dogId, planId, sessionId } = useParams<{
    dogId: string
    /** Absent for a free session (`/dogs/:dogId/sessions/:sessionId`). */
    planId?: string
    sessionId: string
  }>()
  const router = useIonRouter()
  const [presentAlert] = useIonAlert()
  const data = useLiveQuery(() => loadSession(planId, sessionId), [planId, sessionId])

  // Where the session hangs from: its plan, or the dog for a free session.
  const planHref = planId ? `/dogs/${dogId}/plans/${planId}` : `/dogs/${dogId}`
  if (data === undefined) {
    return (
      <PageLayout title="" backHref={planHref}>
        {null}
      </PageLayout>
    )
  }
  if (data === null) {
    return (
      <PageLayout title={t('plans.sessions')} backHref={planHref}>
        <EmptyState message={t('common.notFound')} />
      </PageLayout>
    )
  }

  const { session, rated, notDone } = data
  const title = t('sessions.title', { date: formatDate(session.date) })

  const confirmDelete = () =>
    presentAlert({
      header: t('sessions.deleteTitle'),
      message: t('sessions.deleteMessage'),
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        {
          text: t('common.delete'),
          role: 'destructive',
          handler: () => {
            void deleteSession(session.id).then(() => router.push(planHref, 'back', 'pop'))
          },
        },
      ],
    })

  return (
    <PageLayout
      title={title}
      backHref={planHref}
      actions={
        <>
          <IonButton
            aria-label={t('common.edit')}
            routerLink={`${planHref}/sessions/${session.id}/edit`}
          >
            <IonIcon slot="icon-only" icon={createOutline} />
          </IonButton>
          <IonButton
            aria-label={t('common.delete')}
            color="danger"
            onClick={() => void confirmDelete()}
          >
            <IonIcon slot="icon-only" icon={trashOutline} />
          </IonButton>
        </>
      }
    >
      <div className="ion-padding">
        <h1 className="ion-no-margin">{title}</h1>
        {!planId && (
          <IonText color="medium">
            <p className="ion-no-margin">{t('sessions.freeSession')}</p>
          </IonText>
        )}
        <IonText color="medium">
          <p className="ion-no-margin">
            {t('sessions.duration', {
              // Sessions recorded before durations existed show "--".
              duration:
                session.durationSeconds === undefined
                  ? '--'
                  : formatDuration(session.durationSeconds),
            })}
          </p>
        </IonText>
        <IonText color={session.comment ? undefined : 'medium'}>
          <p className="session-comment">{session.comment || t('sessions.noComment')}</p>
        </IonText>
      </div>

      <IonList inset>
        <IonListHeader>
          <IonLabel>{t('sessions.exercises')}</IonLabel>
        </IonListHeader>
        {rated.map(({ key, title, result }) => (
          <IonItem key={key}>
            <IonLabel className="ion-text-wrap">
              <h2>{title}</h2>
              <StarRating value={result.stars} label={title} />
              {result.note && <p className="session-result__note">{result.note}</p>}
            </IonLabel>
          </IonItem>
        ))}
        {notDone.map(({ key, title }) => (
          <IonItem key={key}>
            <IonLabel color="medium">{title}</IonLabel>
            <IonNote slot="end">{t('sessions.notDone')}</IonNote>
          </IonItem>
        ))}
      </IonList>
    </PageLayout>
  )
}
