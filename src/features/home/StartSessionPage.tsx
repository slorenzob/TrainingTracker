import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonRadio,
  IonRadioGroup,
  useIonRouter,
} from '@ionic/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { listOutline } from 'ionicons/icons'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import EmptyState from '../../components/EmptyState'
import PageLayout from '../../components/PageLayout'
import {
  FREE_SESSION,
  getActiveSession,
  getPlanChoices,
  startActiveSession,
} from '../../db/activeSession'
import { listDogs } from '../../db/dogs'
import { db } from '../../db/schema'
import DogAvatar from '../dogs/DogAvatar'
import { usePlanDates } from '../plans/usePlanDates'
import './home.css'

async function loadPlanStep(dogId: string) {
  const { plans, defaultChoice, lastUsed } = await getPlanChoices(dogId)
  const counts = await Promise.all(
    plans.map((p) =>
      db.planExercises
        .where('planId')
        .equals(p.id)
        .filter((pe) => !pe.archived)
        .count(),
    ),
  )
  return {
    plans: plans.map((plan, i) => ({ plan, exerciseCount: counts[i] })),
    defaultChoice,
    lastUsed,
  }
}

/**
 * Two-step wizard to start a session: pick the dog (skipped when there is only one, or when
 * it comes in `?dog=`), then the plan or a free session without one (preselected: the last
 * one used). Starting opens the in-progress session.
 */
export default function StartSessionPage() {
  const { t } = useTranslation()
  const router = useIonRouter()
  const planDates = usePlanDates()
  const dogs = useLiveQuery(listDogs)
  const requestedDogId = new URLSearchParams(useLocation().search).get('dog') ?? undefined
  const [dogId, setDogId] = useState(requestedDogId)
  /** A plan id, or FREE_SESSION. */
  const [choice, setChoice] = useState<string>()
  const [starting, setStarting] = useState(false)

  const onlyDog = dogs?.length === 1 ? dogs[0] : undefined
  const selectedDogId = onlyDog?.id ?? dogId
  const dog = dogs?.find((d) => d.id === selectedDogId)
  const step = dog ? 'plan' : 'dog'
  const totalSteps = onlyDog ? 1 : 2

  // A session already in progress is resumed rather than replaced.
  useEffect(() => {
    void getActiveSession().then((active) => {
      if (active) router.push('/home/session', 'forward', 'replace')
    })
  }, [router])

  const planStep = useLiveQuery(
    async () => (selectedDogId ? loadPlanStep(selectedDogId) : null),
    [selectedDogId],
  )
  const chosenId = choice ?? planStep?.defaultChoice
  const isFree = chosenId === FREE_SESSION
  const chosen = planStep?.plans.find((p) => p.plan.id === chosenId)
  const canStart = isFree || (chosen !== undefined && chosen.exerciseCount > 0)

  const start = async (free = isFree) => {
    if (!dog || (!free && !chosen)) return
    setStarting(true)
    try {
      await startActiveSession(dog.id, free ? undefined : chosen?.plan.id)
      router.push('/home/session', 'forward', 'replace')
    } finally {
      setStarting(false)
    }
  }

  const changeDogButton = !onlyDog && (
    <IonButton expand="block" fill="clear" onClick={() => setDogId(undefined)}>
      {t('start.changeDog')}
    </IonButton>
  )

  return (
    <PageLayout title={t('start.title')} backHref="/home">
      {dogs?.length === 0 && (
        <>
          <EmptyState message={t('start.noDogs')} />
          <div className="start-footer">
            <IonButton expand="block" routerLink="/dogs">
              {t('start.goToDogs')}
            </IonButton>
          </div>
        </>
      )}

      {dogs && dogs.length > 0 && step === 'dog' && (
        <>
          <p className="start-step">{t('start.step', { current: 1, total: totalSteps })}</p>
          <h1 className="start-heading">{t('start.chooseDog')}</h1>
          <IonList inset>
            {dogs.map((d) => (
              <IonItem
                key={d.id}
                button
                detail
                onClick={() => {
                  setDogId(d.id)
                  setChoice(undefined)
                }}
              >
                <div slot="start">
                  <DogAvatar dog={d} />
                </div>
                <IonLabel>{d.name}</IonLabel>
              </IonItem>
            ))}
          </IonList>
        </>
      )}

      {dog && planStep && (
        <>
          {totalSteps > 1 && (
            <p className="start-step">{t('start.step', { current: 2, total: 2 })}</p>
          )}
          <h1 className="start-heading">{t('start.choosePlan', { dog: dog.name })}</h1>
          {planStep.plans.length === 0 ? (
            <>
              <EmptyState message={t('start.noActivePlans', { dog: dog.name })} />
              <section className="start-free-card" aria-labelledby="start-free-title">
                <div className="start-free-card__text">
                  <span className="start-free-card__icon" aria-hidden>
                    <IonIcon icon={listOutline} />
                  </span>
                  <div>
                    <h2 id="start-free-title">{t('start.freeCardTitle')}</h2>
                    <p>{t('start.freeCardText')}</p>
                  </div>
                </div>
                <IonButton
                  expand="block"
                  size="large"
                  disabled={starting}
                  onClick={() => void start(true)}
                >
                  {t('start.startFree')}
                </IonButton>
              </section>
              <div className="start-footer ion-padding-top">
                <IonButton expand="block" className="button-tonal" routerLink={`/dogs/${dog.id}`}>
                  {t('start.createPlan', { dog: dog.name })}
                </IonButton>
                {changeDogButton}
              </div>
            </>
          ) : (
            <>
              <IonRadioGroup
                className="start-choices"
                value={chosenId}
                onIonChange={(e) => setChoice(e.detail.value as string)}
              >
                <IonList inset>
                  {planStep.plans.map(({ plan, exerciseCount }) => (
                    <IonItem key={plan.id}>
                      <IonRadio value={plan.id} justify="space-between">
                        <IonLabel className="ion-text-wrap">
                          <h2>{plan.name}</h2>
                          <p>{planDates(plan)}</p>
                          <p>{t('plans.exerciseCount', { count: exerciseCount })}</p>
                        </IonLabel>
                      </IonRadio>
                      {plan.id === planStep.defaultChoice && planStep.lastUsed && (
                        <IonNote slot="end">{t('start.lastUsed')}</IonNote>
                      )}
                    </IonItem>
                  ))}
                </IonList>
                <h2 className="start-subheading">{t('start.orFree')}</h2>
                <IonList inset>
                  <IonItem>
                    <span className="start-free-icon" slot="start" aria-hidden>
                      <IonIcon icon={listOutline} />
                    </span>
                    <IonRadio value={FREE_SESSION} justify="space-between">
                      <IonLabel className="ion-text-wrap">
                        <h2>{t('start.freeSession')}</h2>
                        <p>{t('start.freeSessionHelp')}</p>
                      </IonLabel>
                    </IonRadio>
                    {planStep.defaultChoice === FREE_SESSION && planStep.lastUsed && (
                      <IonNote slot="end">{t('start.lastUsed')}</IonNote>
                    )}
                  </IonItem>
                </IonList>
              </IonRadioGroup>
              <div className="start-footer">
                {!isFree && chosen?.exerciseCount === 0 && (
                  <IonNote color="danger" className="ion-padding-bottom" role="alert">
                    {t('start.emptyPlan')}
                  </IonNote>
                )}
                <IonButton
                  expand="block"
                  size="large"
                  disabled={!canStart || starting}
                  onClick={() => void start()}
                >
                  {isFree ? t('start.startFree') : t('start.start')}
                </IonButton>
                {changeDogButton}
              </div>
            </>
          )}
        </>
      )}
    </PageLayout>
  )
}
