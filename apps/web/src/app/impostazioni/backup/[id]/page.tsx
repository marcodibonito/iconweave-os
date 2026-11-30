// Scheda di una copia o di una prova di ripristino: stato, file (solo il nome), impronte, controlli della prova,
// prove fatte su questa copia e «Prova il ripristino» con la conferma (spento con il motivo). Si aggiorna da sola con gli
// eventi `backups`, così una copia o una prova in corso mostra l'esito appena finisce.
import type { BackupRunDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { BackupRunDetailView, BackupStatusPill, NotExternalNotice, RestoreTestPanel } from '../../../../components/backups';
import { LiveTopics } from '../../../../components/live-updates';
import { Card, Notice } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { BACKUP_HREF, BACKUP_KIND, BACKUP_OUTCOMES, backupHref, readBackupOutcome } from '../../../../lib/backup-labels';
import { formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { requestRestoreTest } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Backup · Iconweave OS' };

const BACK = { href: BACKUP_HREF, label: 'Backup' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BackupRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={backupHref(id)} />;
  const result = await apiGet<BackupRunDetailResponse>(`/backups/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={backupHref(id)} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="backup" title="Backup" back={BACK}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const run = result.data;
  const outcome = readBackupOutcome((await searchParams).esito);
  const running = run.status === 'queued' || run.status === 'running';
  return (
    <SettingsFrame
      tab="backup"
      title={BACKUP_KIND[run.kind]}
      back={BACK}
      meta={
        <>
          <BackupStatusPill run={run} />
          <span>{formatDateTime(run.finishedAt ?? run.startedAt ?? run.queuedAt)}</span>
        </>
      }
    >
      <LiveTopics topics={['backups']} />
      {outcome && <Notice tone={BACKUP_OUTCOMES[outcome].tone}>{BACKUP_OUTCOMES[outcome].text}</Notice>}
      <NotExternalNotice />
      {running && <p className="card-note" role="status">In {run.status === 'running' ? 'corso' : 'coda'}: la scheda si aggiorna da sola quando finisce.</p>}
      <BackupRunDetailView run={run} />
      {run.kind === 'backup' && (
        <Card title="Prova il ripristino" className="span-12">
          <RestoreTestPanel run={run} action={requestRestoreTest.bind(null, run.id)} />
        </Card>
      )}
    </SettingsFrame>
  );
}
