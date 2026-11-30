// Ripresa del lavoro interrotto (puntata 65; baseline sezione 7): che cosa si è fermato a metà negli ultimi 30 giorni
// (worker fermato o perso, presa in carico scaduta) e ogni azione esterna incerta, con chi lo riprende, quale effetto
// può essere già avvenuto e che cosa fare. «Chiedi di nuovo» un rapporto con la conferma; il resto si riprende dalla sua
// pagina. Elenco con la regola comune, filtri per tipo e stato. Si aggiorna da solo con gli eventi.
import {
  INTERRUPTED_WORK_KIND_VALUES,
  INTERRUPTED_WORK_STATE_VALUES,
  type InterruptedWorkListResponse,
  type InterruptedWorkSummaryResponse,
} from '@iconweave/contracts';
import { ShieldIcon } from '../../../components/icons';
import { InterruptedWorkCounts, InterruptedWorkTable } from '../../../components/interrupted-work';
import { LiveTopics } from '../../../components/live-updates';
import { Card, EmptyState, FilterLinks, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import {
  INTERRUPTED_KIND,
  INTERRUPTED_STATE_FILTER,
  INTERRUPTED_WORK_FILTERS,
  INTERRUPTED_WORK_HREF,
  INTERRUPTED_WORK_INTRO,
  interruptedSummaryText,
  RESUME_OUTCOMES,
} from '../../../lib/interrupted-work-labels';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { readOutcome } from '../../../lib/model-forms';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { resumeReport } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ripresa · Impostazioni · Iconweave OS' };

const BASE = INTERRUPTED_WORK_HREF;

export default async function InterruptedWorkPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, INTERRUPTED_WORK_FILTERS);
  // L'API non ha ricerca testuale.
  params.q = '';
  const [summary, list] = await Promise.all([
    apiGet<InterruptedWorkSummaryResponse>('/interrupted-work/summary'),
    apiGet<InterruptedWorkListResponse>(`/interrupted-work${apiListQuery(params, INTERRUPTED_WORK_FILTERS)}`),
  ]);
  if (summary.kind === 'unreachable' || summary.kind === 'not-found' || list.kind === 'unreachable' || list.kind === 'not-found') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const outcome = readOutcome(RESUME_OUTCOMES, search.esito);
  const filtered = Boolean(params.filters.tipo || params.filters.stato);

  return (
    <SettingsFrame
      tab="ripresa"
      title="Ripresa del lavoro interrotto"
      meta={
        summary.kind === 'ok' ? (
          <Pill tone={summary.data.staleOpen > 0 ? 'danger' : summary.data.open > 0 ? 'warning' : 'success'}>{interruptedSummaryText(summary.data)}</Pill>
        ) : undefined
      }
    >
      <LiveTopics topics={['reports', 'comparisons', 'backups', 'imports', 'mail', 'calendar', 'ledger']} />
      {outcome && <Notice tone={RESUME_OUTCOMES[outcome].tone}>{RESUME_OUTCOMES[outcome].text}</Notice>}
      <div className="grid">
        <Card title="Che cosa trovi qui" className="span-7">
          <p className="card-note">{INTERRUPTED_WORK_INTRO}</p>
          <p className="card-note">
            Un rapporto si chiede di nuovo da qui o dalla sua scheda, con la tua conferma: parte un rapporto nuovo, collegato a quello
            interrotto. Backup, importazioni, letture e sincronizzazioni le riprende la prossima esecuzione pianificata, oppure le chiedi
            dalla loro pagina. Un’azione esterna incerta si chiude solo con la verifica presso il fornitore o a mano con la prova.
          </p>
        </Card>
        <Card title="In breve" className="span-5">
          {summary.kind === 'ok' ? <InterruptedWorkCounts summary={summary.data} /> : <Notice tone="error">{summary.message}</Notice>}
        </Card>
      </div>
      <div className="grid">
        <Card title="Lavoro interrotto" className="span-12">
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per tipo"
              items={[
                { label: 'Tutti i tipi', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !params.filters.tipo },
                ...INTERRUPTED_WORK_KIND_VALUES.map((value) => ({
                  label: INTERRUPTED_KIND[value],
                  href: listHref(BASE, params, { filters: { tipo: value } }),
                  active: params.filters.tipo === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !params.filters.stato },
                ...INTERRUPTED_WORK_STATE_VALUES.map((value) => ({
                  label: INTERRUPTED_STATE_FILTER[value],
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: params.filters.stato === value,
                })),
              ]}
            />
          </div>
          {list.kind === 'error' ? (
            <Notice tone="error">{list.message}</Notice>
          ) : list.data.items.length === 0 ? (
            <EmptyState icon={<ShieldIcon size={26} />} title={filtered ? 'Nessuna interruzione con questi filtri' : 'Nessun lavoro interrotto'}>
              {filtered
                ? 'Togli i filtri per vedere tutto il lavoro interrotto.'
                : `Negli ultimi ${list.data.windowDays} giorni nessun lavoro si è fermato a metà e nessuna azione esterna è incerta.`}
            </EmptyState>
          ) : (
            <>
              <InterruptedWorkTable
                items={list.data.items}
                resumeAction={(reportId) => resumeReport.bind(null, reportId, 'ripresa')}
                caption="Lavoro interrotto: prima da riprendere, poi dal più recente"
              />
              <Pagination {...listPagination(BASE, params, list.data.total, list.data.items.length)} />
            </>
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}
