// Anteprima delle esecuzioni interrotte dal sonno del computer (puntata 107, solo in sviluppo): le pillole e gli avvisi delle
// quattro pagine (importazioni, letture della posta, sincronizzazioni del calendario, backup), con dati dimostrativi.
import { BackupStatusPill } from '../../components/backups';
import { SyncRunStatusPill } from '../../components/calendar';
import { ImportStatusPill } from '../../components/invoices';
import { MailRunStatusPill } from '../../components/mail';
import { Card, DataList, Notice } from '../../components/ui';
import { SYSTEM_SLEPT_CODE, systemSleptText } from '../../lib/system-sleep-labels';

const slept = { status: 'failed', outcomeCode: SYSTEM_SLEPT_CODE } as const;

export function SystemSleepPreview() {
  return (
    <Card title="Interrotte dal sonno del computer (demo)" className="span-12">
      <DataList
        items={[
          { label: 'Importazione da Fatture in Cloud', value: <ImportStatusPill run={slept} /> },
          { label: 'Lettura della posta', value: <MailRunStatusPill run={slept} /> },
          { label: 'Sincronizzazione del calendario', value: <SyncRunStatusPill run={slept} /> },
          { label: 'Copia di backup', value: <BackupStatusPill run={{ kind: 'backup', status: 'failed', passed: null, errorCode: SYSTEM_SLEPT_CODE }} /> },
          { label: 'Errore vero, per confronto', value: <ImportStatusPill run={{ status: 'failed', outcomeCode: 'UNAUTHORIZED' }} /> },
        ]}
      />
      <Notice tone="info">{systemSleptText('schedule')}</Notice>
      <Notice tone="info">{systemSleptText('manual')}</Notice>
    </Card>
  );
}
