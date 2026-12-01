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
  useIonAlert,
  useIonRouter,
} from '@ionic/react'
import {
  add,
  informationCircleOutline,
  listOutline,
  pause,
  play,
  trashOutline,
} from 'ionicons/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import EmptyState from '../../components/EmptyState'
import PageLayout from '../../components/PageLayout'
import StarRating from '../../components/StarRating'
import { useAppToast } from '../../components/useAppToast'
import { useNow } from '../../components/useNow'
import {
  addActiveExercises,
  discardActiveSession,
  elapsedMs,
  finishActiveSession,
  getActiveSession,
  pauseActiveSession,
  removeActiveExercise,
  resumeActiveSession,
  setActiveComment,
  setActiveRating,
} from '../../db/activeSession'
import { getPlanExercises } from '../../db/plans'
import { db } from '../../db/schema'
import type { ActiveSession, Dog, Exercise, Plan, RatingDraft } from '../../db/types'
import { formatDuration, formatTimer } from '../../i18n/format'
import MediaGallery from '../../media/MediaGallery'
import SessionExercisePicker from '../sessions/SessionExercisePicker'
import '../sessions/sessions.css'
import './home.css'

/** An exercise on the page; `key` is its PlanExercise id, or its Exercise id in a free session. */
interface Row {
  key: string
  exercise: Exercise
}

interface Loaded {
  active: ActiveSession
  dog: Dog
  /** Absent for a free session. */
  plan?: Plan
  planRows: Row[]
}

const isExercise = (e: Exercise | undefined): e is Exercise => e !== undefined

/**
 * The session being trained: the plan's exercises (or, in a free session, those added from
 * the library) with stars and a note, a comment and a pausable timer. Each change is saved
 * at once so the session survives the app closing; "Terminar sesión" turns it into a
 * regular session.
 */
export default function ActiveSessionPage() {
  const { t } = useTranslation()
  const router = useIonRouter()
  const presentToast = useAppToast()
  const [presentAlert] = useIonAlert()
  const [state, setState] = useState<'loading' | 'ready' | 'none'>('loading')
  const [data, setData] = useState<Loaded>()
  // Free session: the exercises added so far, in order.
  const [freeRows, setFreeRows] = useState<Exercise[]>([])
  const [picking, setPicking] = useState(false)
  // Edited locally and written through, so typing never waits on IndexedDB.
  const [ratings, setRatings] = useState<Record<string, RatingDraft>>({})
  const [comment, setComment] = useState('')
  const [runningSince, setRunningSince] = useState<string>()
  const [elapsed, setElapsed] = useState(0)
  const [openInfo, setOpenInfo] = useState<string>()
  const [error, setError] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const writes = useRef(Promise.resolve())
  const now = useNow(Boolean(runningSince))

  useEffect(() => {
    void (async () => {
      const active = await getActiveSession()
      if (!active) return setState('none')
      const [dog, plan] = await Promise.all([
        db.dogs.get(active.dogId),
        active.planId ? db.plans.get(active.planId) : undefined,
      ])
      if (!dog || (active.planId && !plan)) {
        await discardActiveSession()
        void presentToast({ message: t('active.gone'), color: 'warning' })
        return setState('none')
      }
      const planRows = plan
        ? (await getPlanExercises(plan.id)).map((pe) => ({ key: pe.id, exercise: pe.exercise }))
        : []
      // Exercises deleted from the library meanwhile are dropped.
      const free = plan
        ? []
        : (await db.exercises.bulkGet(active.exerciseIds ?? [])).filter(isExercise)
      setData({ active, dog, plan, planRows })
      setFreeRows(free)
      setRatings(active.ratings)
      setComment(active.comment)
      setRunningSince(active.runningSince)
      setElapsed(active.elapsedMs)
      setState('ready')
    })()
  }, [presentToast, t])

  const isFree = data !== undefined && !data.plan
  const rows: Row[] = isFree
    ? freeRows.map((e) => ({ key: e.id, exercise: e }))
    : (data?.planRows ?? [])
  const inSessionIds = useMemo(() => new Set(freeRows.map((e) => e.id)), [freeRows])

  /**
   * Queues a write so finishing waits for every pending change. A failed write is logged
   * and the queue carries on, so it can never block finishing or discarding.
   */
  const persist = (write: () => Promise<unknown>) => {
    writes.current = writes.current.then(write).then(
      () => undefined,
      (e: unknown) => console.error('Could not save the session in progress', e),
    )
  }

  /**
   * Back to Inicio. It is normally the page underneath (opened from Inicio or the wizard),
   * so go back to it: replacing the current page with the one below leaves Ionic showing
   * this page. Opened directly (e.g. after a reload), Inicio becomes the tab's root.
   */
  const leave = () => {
    if (router.canGoBack()) router.goBack()
    else router.push('/home', 'root', 'replace')
  }

  const rate = (key: string, changes: Partial<RatingDraft>) => {
    setRatings((current) => ({
      ...current,
      [key]: { ...(current[key] ?? { note: '' }), ...changes },
    }))
    setError(false)
    persist(() => setActiveRating(key, changes))
  }

  const addExercises = async (ids: string[]) => {
    const fresh = ids.filter((id) => !inSessionIds.has(id))
    if (fresh.length === 0) return
    const found = (await db.exercises.bulkGet(fresh)).filter(isExercise)
    setFreeRows((current) => [...current, ...found])
    persist(() => addActiveExercises(found.map((e) => e.id)))
  }

  const removeExercise = (exerciseId: string) => {
    setFreeRows((current) => current.filter((e) => e.id !== exerciseId))
    setRatings((current) => {
      const next = { ...current }
      delete next[exerciseId]
      return next
    })
    if (openInfo === exerciseId) setOpenInfo(undefined)
    persist(() => removeActiveExercise(exerciseId))
  }

  const toggleTimer = () => {
    const at = new Date()
    if (runningSince) {
      setElapsed(elapsedMs({ elapsedMs: elapsed, runningSince }, at))
      setRunningSince(undefined)
      persist(() => pauseActiveSession(at))
    } else {
      setRunningSince(at.toISOString())
      persist(() => resumeActiveSession(at))
    }
  }

  const finish = async () => {
    if (!rows.some((row) => ratings[row.key]?.stars !== undefined)) {
      setError(true)
      return
    }
    setFinishing(true)
    try {
      await writes.current
      const session = await finishActiveSession()
      void presentToast({
        message: t('active.saved', { duration: formatDuration(session.durationSeconds ?? 0) }),
      })
      leave()
    } finally {
      setFinishing(false)
    }
  }

  const confirmDiscard = () =>
    presentAlert({
      header: t('active.discardTitle'),
      message: t('active.discardMessage'),
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        {
          text: t('home.discard'),
          role: 'destructive',
          handler: () => {
            void writes.current.then(discardActiveSession).then(leave)
          },
        },
      ],
    })

  if (state !== 'ready' || !data) {
    return (
      <PageLayout title={t('active.title')} backHref="/home">
        {state === 'none' && <EmptyState message={t('active.none')} />}
      </PageLayout>
    )
  }

  const time = elapsedMs({ elapsedMs: elapsed, runningSince }, now)
  const addButton = (
    <IonButton className="button-tonal" expand="block" onClick={() => setPicking(true)}>
      <IonIcon slot="start" icon={add} aria-hidden />
      {t('sessions.addExercises')}
    </IonButton>
  )

  return (
    <PageLayout title={t('active.title')} backHref="/home">
      <div className="active-header">
        <div>
          <h1>{data.dog.name}</h1>
          {data.plan ? (
            <p>{data.plan.name}</p>
          ) : (
            <p className="active-header__free">
              <IonIcon icon={listOutline} aria-hidden />
              {t('start.freeSession')}
            </p>
          )}
        </div>
        <span
          className={`active-timer${runningSince ? '' : ' active-timer--paused'}`}
          role="timer"
          aria-label={t('active.timer')}
        >
          {formatTimer(time)}
        </span>
      </div>
      <div className="start-footer ion-padding-top">
        <IonButton expand="block" fill="outline" onClick={toggleTimer}>
          <IonIcon slot="start" icon={runningSince ? pause : play} aria-hidden />
          {runningSince ? t('active.pause') : t('active.resume')}
        </IonButton>
      </div>

      <IonListHeader>
        <IonLabel>{t('sessions.exercises')}</IonLabel>
        {isFree && rows.length > 0 && (
          <IonNote className="active-count">{t('active.added', { count: rows.length })}</IonNote>
        )}
      </IonListHeader>
      {isFree && rows.length === 0 ? (
        <div className="session-free-empty">
          <IonIcon icon={listOutline} aria-hidden />
          <p>{t('active.freeEmpty')}</p>
          <IonButton className="button-tonal" onClick={() => setPicking(true)}>
            <IonIcon slot="start" icon={add} aria-hidden />
            {t('sessions.addExercises')}
          </IonButton>
        </div>
      ) : (
        <>
          <IonText color="medium">
            <p className="session-help">{t('sessions.exercisesHelp')}</p>
          </IonText>
          <IonList inset>
            {rows.map(({ key, exercise }) => {
              const rating = ratings[key]
              const infoOpen = openInfo === key
              const hasInfo = Boolean(exercise.description || exercise.media.length)
              return (
                <IonItem key={key} className="session-exercise">
                  <div className="session-exercise__body">
                    <div className="session-exercise__title">
                      <strong>{exercise.title}</strong>
                      <span>
                        {hasInfo && (
                          <IonButton
                            fill="clear"
                            size="small"
                            aria-expanded={infoOpen}
                            aria-label={t(infoOpen ? 'active.hideInfo' : 'active.showInfo', {
                              title: exercise.title,
                            })}
                            onClick={() => setOpenInfo(infoOpen ? undefined : key)}
                          >
                            <IonIcon slot="icon-only" icon={informationCircleOutline} />
                          </IonButton>
                        )}
                        {isFree && (
                          <IonButton
                            fill="clear"
                            size="small"
                            className="session-exercise__remove"
                            aria-label={t('sessions.removeExercise', { title: exercise.title })}
                            onClick={() => removeExercise(exercise.id)}
                          >
                            <IonIcon slot="icon-only" icon={trashOutline} />
                          </IonButton>
                        )}
                      </span>
                    </div>
                    {infoOpen && (
                      <>
                        {exercise.description && (
                          <p className="active-exercise__info">{exercise.description}</p>
                        )}
                        {exercise.media.length > 0 && (
                          <div className="active-exercise__media">
                            <MediaGallery items={exercise.media} />
                          </div>
                        )}
                      </>
                    )}
                    <StarRating
                      size="large"
                      label={exercise.title}
                      value={rating?.stars}
                      onChange={(stars) => rate(key, { stars })}
                    />
                    {rating?.stars !== undefined && (
                      <IonInput
                        aria-label={t('sessions.note', { title: exercise.title })}
                        placeholder={t('sessions.notePlaceholder')}
                        value={rating.note}
                        autocapitalize="sentences"
                        onIonInput={(e) => rate(key, { note: e.detail.value ?? '' })}
                      />
                    )}
                  </div>
                </IonItem>
              )
            })}
          </IonList>
          {isFree && <div className="session-add">{addButton}</div>}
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
            onIonInput={(e) => {
              const value = e.detail.value ?? ''
              setComment(value)
              persist(() => setActiveComment(value))
            }}
          />
        </IonItem>
      </IonList>

      <div className="start-footer">
        <IonButton expand="block" size="large" disabled={finishing} onClick={() => void finish()}>
          {t('active.finish')}
        </IonButton>
        <IonButton expand="block" fill="clear" color="danger" onClick={() => void confirmDiscard()}>
          {t('active.discard')}
        </IonButton>
      </div>

      {isFree && (
        <SessionExercisePicker
          isOpen={picking}
          dogId={data.dog.id}
          inSessionIds={inSessionIds}
          onDismiss={(ids) => {
            setPicking(false)
            if (ids) void addExercises(ids)
          }}
        />
      )}
    </PageLayout>
  )
}
