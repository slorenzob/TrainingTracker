import {
  IonButton,
  IonButtons,
  IonCheckbox,
  IonContent,
  IonFooter,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonNote,
  IonSearchbar,
  IonTitle,
  IonToolbar,
} from '@ionic/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import EmptyState from '../../components/EmptyState'
import { listExercises } from '../../db/exercises'
import { getLastPracticedDates } from '../../db/stats'
import { todayIso } from '../../db/utils'
import { formatSince, normalizeForSearch } from '../../i18n/format'
import './sessions.css'

interface SessionExercisePickerProps {
  isOpen: boolean
  dogId: string
  /** Exercises already in the session: listed ticked and disabled, so a search still finds them. */
  inSessionIds: ReadonlySet<string>
  /** Called with the picked exercise ids in the order they were ticked, or nothing on cancel. */
  onDismiss: (selectedIds?: string[]) => void
}

/**
 * Bottom sheet to add library exercises to a free session: the whole library, filtered by
 * name, with when the dog last practised each one. Picks survive changing the search.
 */
export default function SessionExercisePicker({
  isOpen,
  dogId,
  inSessionIds,
  onDismiss,
}: SessionExercisePickerProps) {
  const { t } = useTranslation()
  const exercises = useLiveQuery(listExercises)
  const lastDates = useLiveQuery(() => getLastPracticedDates(dogId), [dogId])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const today = todayIso()

  const matches = useMemo(() => {
    const q = normalizeForSearch(query.trim())
    return (exercises ?? []).filter((e) => !q || normalizeForSearch(e.title).includes(q))
  }, [exercises, query])

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => (checked ? [...current, id] : current.filter((s) => s !== id)))

  const reset = () => {
    setQuery('')
    setSelected([])
  }

  const total = exercises?.length ?? 0
  const countLine = [
    query.trim()
      ? t('picker.matches', { count: matches.length, total })
      : t('picker.total', { count: total }),
    ...(selected.length ? [t('picker.selected', { count: selected.length })] : []),
  ].join(' · ')

  return (
    <IonModal
      isOpen={isOpen}
      breakpoints={[0, 0.92]}
      initialBreakpoint={0.92}
      // Keeps the footer with the add button visible below the list at the 92% height.
      expandToScroll={false}
      onWillPresent={reset}
      onDidDismiss={() => onDismiss()}
      className="exercise-sheet"
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('picker.title')}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => onDismiss()}>{t('common.cancel')}</IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSearchbar
            placeholder={t('exercises.search')}
            value={query}
            onIonInput={(e) => setQuery(e.detail.value ?? '')}
          />
        </IonToolbar>
        {total > 0 && (
          <p className="exercise-sheet__count" aria-live="polite">
            {countLine}
          </p>
        )}
      </IonHeader>
      <IonContent>
        {exercises && total === 0 && <EmptyState message={t('picker.empty')} />}
        {query.trim() && matches.length === 0 && total > 0 && (
          <EmptyState message={t('picker.noMatches', { query: query.trim() })} />
        )}
        <IonList>
          {matches.map((exercise) => {
            const done = inSessionIds.has(exercise.id)
            const last = lastDates?.get(exercise.id)
            return (
              <IonItem key={exercise.id}>
                <IonCheckbox
                  justify="start"
                  labelPlacement="end"
                  checked={done || selected.includes(exercise.id)}
                  disabled={done}
                  onIonChange={(e) => toggle(exercise.id, e.detail.checked)}
                >
                  <IonLabel className="ion-text-wrap">
                    <h2>{exercise.title}</h2>
                    <IonNote>
                      {done
                        ? t('picker.inSession')
                        : last
                          ? t('picker.lastPracticed', { when: formatSince(last, today) })
                          : t('picker.neverPracticed')}
                    </IonNote>
                  </IonLabel>
                </IonCheckbox>
              </IonItem>
            )
          })}
        </IonList>
      </IonContent>
      <IonFooter>
        <IonToolbar className="exercise-sheet__footer">
          <IonButton
            expand="block"
            disabled={selected.length === 0}
            onClick={() => onDismiss(selected)}
          >
            {selected.length > 0 ? t('picker.add', { count: selected.length }) : t('common.add')}
          </IonButton>
        </IonToolbar>
      </IonFooter>
    </IonModal>
  )
}
