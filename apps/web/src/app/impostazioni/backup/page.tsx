// Backup cifrati e prova di ripristino (migrazione 0062): stato dichiarato dal worker in passi onesti, avviso fisso che la
// copia non è ancora esterna, ultima copia e ultima prova contro RPO e RTO, «Copia adesso» con la conferma (spento con il
// motivo), impostazioni a versioni con i valori proposti detti tali, storia delle versioni ed elenco delle esecuzioni a
// pagine con i filtri per tipo e stato. Si aggiorna da solo con gli eventi `backups`.
import {
  BACKUP_RUN_KIND_VALUES,
  BACKUP_RUN_STATUS_VALUES,
  type BackupRunListResponse,
  type BackupSettingsVersionListResponse,
  type BackupSummaryResponse,
} from '@iconweave/contracts';
import { BackupObjectives, BackupRequestPanel, BackupRunsTable, BackupSettingsForm, BackupSettingsVersions, BackupSteps, NotExternalNotice } from '../../../components/backups';
import { ShieldIcon } from '../../../components/icons';
import { LiveTopics } from '../../../components/live-updates';
import { Card, EmptyState, FilterLinks, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { BACKUP_FILTERS, BACKUP_HREF, BACKUP_KIND, BACKUP_OUTCOMES, BACKUP_STATUS_FILTER, backupHeadline, readBackupOutcome } from '../../../lib/backup-labels';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { requestBackup, saveBackupSettings } from './actions';
import { WorkerQueueNote } from '../../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Backup · Impostazioni · Iconweave OS' };

const BASE = BACKUP_HREF;
/** La storia delle versioni sta nella stessa pagina dell'elenco: i suoi parametri sono propri. */
const VERSIONS_LIMIT = 10;

export default async function BackupPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, BACKUP_FILTERS);
  // L'API non ha ricerca testuale.
  params.q = '';
  const [summary, runs, versions] = await Promise.all([
    apiGet<BackupSummaryResponse>('/backups/summary'),
    apiGet<BackupRunListResponse>(`/backups${apiListQuery(params, BACKUP_FILTERS)}`),
    apiGet<BackupSettingsVersionListResponse>(`/backups/settings/versions?limit=${VERSIONS_LIMIT}`),
  ]);
  if (summary.kind === 'unreachable' || summary.kind === 'not-found' || runs.kind === 'unreachable' || runs.kind === 'not-found') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const outcome = readBackupOutcome(search.esito);
  const headline = summary.kind === 'ok' ? backupHeadline(summary.data.connection) : null;
  const filtered = Boolean(params.filters.tipo || params.filters.stato);
  const active = summary.kind === 'ok' && summary.data.active !== null;

  return (
    <SettingsFrame
      tab="backup"
      title="Backup e ripristino"
      meta={headline ? <Pill tone={headline.tone}>{headline.label}</Pill> : undefined}
    >
      <LiveTopics topics={['backups']} />
      {outcome && <Notice tone={BACKUP_OUTCOMES[outcome].tone}>{BACKUP_OUTCOMES[outcome].text}</Notice>}
      <NotExternalNotice />
      {summary.kind === 'error' ? (
        <Notice tone="error">{summary.message}</Notice>
      ) : (
        <div className="grid">
          <Card title="Stato" className="span-6">
            <BackupSteps summary={summary.data} />
          </Card>
          <Card title="Copia e ripristino" className="span-6">
            <BackupObjectives summary={summary.data} />
            <BackupRequestPanel summary={summary.data} action={requestBackup} />
            <WorkerQueueNote />
            {active && <p className="card-note">La pagina si aggiorna da sola quando l’esecuzione finisce.</p>}
          </Card>
          <Card title="Impostazioni" className="span-6">
            <BackupSettingsForm key={summary.data.settings.version} settings={summary.data.settings} action={saveBackupSettings} />
          </Card>
          <Card title="Versioni delle impostazioni" className="span-6">
            {versions.kind === 'ok' ? (
              <>
                <BackupSettingsVersions versions={versions.data.items} />
                {versions.data.total > versions.data.items.length && (
                  <p className="card-note">Le {VERSIONS_LIMIT} più recenti di {versions.data.total}.</p>
                )}
              </>
            ) : (
              <Notice tone="error">Le versioni non sono disponibili in questo momento: ricarica la pagina tra poco.</Notice>
            )}
          </Card>
        </div>
      )}
      <div className="grid">
      <Card title="Copie e prove" className="span-12">
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per tipo"
            items={[
              { label: 'Copie e prove', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !params.filters.tipo },
              ...BACKUP_RUN_KIND_VALUES.map((value) => ({ label: BACKUP_KIND[value], href: listHref(BASE, params, { filters: { tipo: value } }), active: params.filters.tipo === value })),
            ]}
          />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !params.filters.stato },
              ...BACKUP_RUN_STATUS_VALUES.map((value) => ({
                label: BACKUP_STATUS_FILTER[value],
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: params.filters.stato === value,
              })),
            ]}
          />
        </div>
        {runs.kind === 'error' ? (
          <Notice tone="error">{runs.message}</Notice>
        ) : runs.data.items.length === 0 ? (
          <EmptyState icon={<ShieldIcon size={26} />} title={filtered ? 'Nessuna esecuzione con questi filtri' : 'Nessuna copia finora'}>
            {filtered ? 'Togli i filtri per vedere tutte le esecuzioni.' : 'Le copie e le prove di ripristino, chieste a mano o pianificate, compaiono qui con il loro esito.'}
          </EmptyState>
        ) : (
          <>
            <BackupRunsTable items={runs.data.items} caption="Copie e prove di ripristino, dalla più recente" />
            <Pagination {...listPagination(BASE, params, runs.data.total, runs.data.items.length)} />
          </>
        )}
      </Card>
      </div>
    </SettingsFrame>
  );
}
