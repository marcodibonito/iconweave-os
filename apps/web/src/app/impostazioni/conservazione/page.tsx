// Conservazione dei dati (migrazione 0064): stato in parole, che cosa si toglie e che cosa non si tocca mai, giorni da
// tenere in due passi (anteprima dall'API con il numero di eventi che oggi si toglierebbero, poi conferma), «Pulisci
// adesso» con la conferma (spento con il motivo), versioni delle impostazioni ed elenco delle pulizie a pagine con il
// filtro per stato. Senza una scelta salvata nessun evento si toglie: il valore proposto è solo detto. Si aggiorna da solo
// con gli eventi `retention`.
import {
  RETENTION_RUN_STATUS_VALUES,
  type RetentionPreviewResponse,
  type RetentionRunListResponse,
  type RetentionSettingsVersionListResponse,
  type RetentionSummaryResponse,
} from '@iconweave/contracts';
import { ClockIcon } from '../../../components/icons';
import { LiveTopics } from '../../../components/live-updates';
import { RetentionRunPanel, RetentionRunsTable, RetentionScope, RetentionSettingsForm, RetentionSettingsVersions, RetentionState } from '../../../components/retention';
import { Card, EmptyState, FilterLinks, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import {
  RETENTION_FILTERS,
  RETENTION_HREF,
  RETENTION_OUTCOMES,
  RETENTION_STATUS_FILTER,
  readRetentionDays,
  readRetentionOutcome,
  retentionHeadline,
} from '../../../lib/retention-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { requestRetentionRun, saveRetentionSettings } from './actions';
import { WorkerQueueNote } from '../../../components/worker-status';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Conservazione · Impostazioni · Iconweave OS' };

const BASE = RETENTION_HREF;
/** La storia delle versioni sta nella stessa pagina dell'elenco: mostra le più recenti. */
const VERSIONS_LIMIT = 10;

export default async function RetentionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, RETENTION_FILTERS);
  // L'API non ha ricerca testuale.
  params.q = '';
  const days = readRetentionDays(search.giorni);
  const [summary, runs, versions, preview] = await Promise.all([
    apiGet<RetentionSummaryResponse>('/retention'),
    apiGet<RetentionRunListResponse>(`/retention/runs${apiListQuery(params, RETENTION_FILTERS)}`),
    apiGet<RetentionSettingsVersionListResponse>(`/retention/settings/versions?limit=${VERSIONS_LIMIT}`),
    days === null ? Promise.resolve(null) : apiGet<RetentionPreviewResponse>(`/retention/preview?days=${days}`),
  ]);
  if (summary.kind === 'unreachable' || summary.kind === 'not-found' || runs.kind === 'unreachable' || runs.kind === 'not-found') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const outcome = readRetentionOutcome(search.esito);
  const headline = summary.kind === 'ok' ? retentionHeadline(summary.data.settings) : null;
  const filtered = Boolean(params.filters.stato);
  const invalidDays = search.giorni !== undefined && days === null;

  return (
    <SettingsFrame tab="conservazione" title="Conservazione dei dati" meta={headline ? <Pill tone={headline.tone}>{headline.label}</Pill> : undefined}>
      <LiveTopics topics={['retention']} />
      {outcome && <Notice tone={RETENTION_OUTCOMES[outcome].tone}>{RETENTION_OUTCOMES[outcome].text}</Notice>}
      {summary.kind === 'error' ? (
        <Notice tone="error">{summary.message}</Notice>
      ) : (
        <div className="grid">
          <Card title="Stato" className="span-6">
            <RetentionState summary={summary.data} />
          </Card>
          <Card title="Che cosa si toglie" className="span-6">
            <RetentionScope />
          </Card>
          <Card title="Giorni da tenere" className="span-6" id="giorni">
            {invalidDays && <Notice tone="error">Giorni non validi: scrivi un numero intero da 1 a 365.</Notice>}
            {preview !== null && preview.kind !== 'ok' && (
              <Notice tone="error">L’anteprima non è disponibile in questo momento: riprova tra poco.</Notice>
            )}
            <RetentionSettingsForm
              key={`${summary.data.settings.version}-${days ?? ''}`}
              settings={summary.data.settings}
              preview={preview !== null && preview.kind === 'ok' ? preview.data : null}
              action={saveRetentionSettings}
            />
          </Card>
          <Card title="Pulisci adesso" className="span-6">
            <RetentionRunPanel summary={summary.data} action={requestRetentionRun} />
            <WorkerQueueNote />
          </Card>
          <Card title="Versioni delle impostazioni" className="span-12">
            {versions.kind === 'ok' ? (
              <>
                <RetentionSettingsVersions versions={versions.data.items} />
                {versions.data.total > versions.data.items.length && <p className="card-note">Le {VERSIONS_LIMIT} più recenti di {versions.data.total}.</p>}
              </>
            ) : (
              <Notice tone="error">Le versioni non sono disponibili in questo momento: ricarica la pagina tra poco.</Notice>
            )}
          </Card>
        </div>
      )}
      <div className="grid">
        <Card title="Pulizie" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !params.filters.stato },
                ...RETENTION_RUN_STATUS_VALUES.map((value) => ({
                  label: RETENTION_STATUS_FILTER[value],
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: params.filters.stato === value,
                })),
              ]}
            />
          </div>
          {runs.kind === 'error' ? (
            <Notice tone="error">{runs.message}</Notice>
          ) : runs.data.items.length === 0 ? (
            <EmptyState icon={<ClockIcon size={26} />} title={filtered ? 'Nessuna pulizia con questo filtro' : 'Nessuna pulizia finora'}>
              {filtered ? 'Togli il filtro per vedere tutte le pulizie.' : 'Le pulizie degli eventi, chieste a mano o di ogni notte, compaiono qui con il loro esito.'}
            </EmptyState>
          ) : (
            <>
              <RetentionRunsTable items={runs.data.items} caption="Pulizie degli eventi, dalla più recente" />
              <Pagination {...listPagination(BASE, params, runs.data.total, runs.data.items.length)} />
            </>
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}
