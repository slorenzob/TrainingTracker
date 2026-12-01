import { IonItem, IonLabel, IonList, IonListHeader, IonText } from '@ionic/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useTranslation } from 'react-i18next'
import StarRating from '../../components/StarRating'
import { listFreeSessionSummaries } from '../../db/sessions'
import { formatAverage, formatDate, formatDuration } from '../../i18n/format'
import './sessions.css'

/** The dog's sessions without a plan, newest first. Hidden while there are none. */
export default function FreeSessionsList({ dogId }: { dogId: string }) {
  const { t } = useTranslation()
  const sessions = useLiveQuery(() => listFreeSessionSummaries(dogId), [dogId])
  if (!sessions?.length) return null

  return (
    <>
      <IonListHeader>
        <IonLabel>{t('sessions.freeSessions')}</IonLabel>
      </IonListHeader>
      <IonText color="medium">
        <p className="session-help">{t('sessions.freeSessionsHelp')}</p>
      </IonText>
      <IonList inset>
        {sessions.map((session) => (
          <IonItem key={session.id} routerLink={`/dogs/${dogId}/sessions/${session.id}`} detail>
            <IonLabel>
              <h2>{formatDate(session.date)}</h2>
              <p>
                {t('sessions.rated', { count: session.ratedCount })}
                {session.average !== undefined &&
                  ` · ${t('sessions.average', { value: formatAverage(session.average) })}`}
                {session.durationSeconds !== undefined &&
                  ` · ${formatDuration(session.durationSeconds)}`}
              </p>
              {session.comment && <p>{session.comment}</p>}
            </IonLabel>
            {session.average !== undefined && (
              <div slot="end">
                <StarRating value={Math.round(session.average)} />
              </div>
            )}
          </IonItem>
        ))}
      </IonList>
    </>
  )
}
