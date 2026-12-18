// Notifiche Telegram con dati dimostrativi (anteprima dello stile, solo in sviluppo): gli avvisi dei compiti degli agenti
// nell'elenco (inviato, nel silenzio notturno, non più necessario) e le preferenze col loro gruppo: spegnerlo chiede
// conferma. Nessuna chiamata all'API, nessun messaggio.
import { NotificationSettingsForm } from '../../components/notification-settings-form';
import { NoticesTable } from '../../components/notifications';
import { Card } from '../../components/ui';
import { previewSubmit } from './actions';
import { DEMO_CONNECTION_NOTICES, DEMO_NOTICES_NOW, DEMO_NOTIFICATION_SETTINGS, DEMO_REPORT_NOTICES, DEMO_TASK_NOTICES } from './notifications-preview-data';

export function NotificationsPreview() {
  return (
    <>
      <Card title="Avvisi dei compiti degli agenti (demo)" className="span-12">
        <NoticesTable rows={DEMO_TASK_NOTICES} now={DEMO_NOTICES_NOW} caption="Avvisi dimostrativi, dal più recente" />
      </Card>
      <Card title="Avviso di un rapporto pianificato che non parte (demo)" className="span-12">
        <NoticesTable rows={DEMO_REPORT_NOTICES} now={DEMO_NOTICES_NOW} caption="Avviso dimostrativo" />
      </Card>
      <Card title="Avvisi dei collegamenti (demo)" className="span-12">
        <NoticesTable rows={DEMO_CONNECTION_NOTICES} now={DEMO_NOTICES_NOW} caption="Avvisi dimostrativi, dal più recente" />
      </Card>
      <Card title="Preferenze delle notifiche (demo)" className="span-12">
        <NotificationSettingsForm settings={DEMO_NOTIFICATION_SETTINGS} action={previewSubmit} />
      </Card>
    </>
  );
}
