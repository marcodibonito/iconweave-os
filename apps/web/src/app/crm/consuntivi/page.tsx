// Indicatori del primo caso d'uso (UC 01) per anno: conversione, costo degli agenti per offerta accettata, tempo medio
// di qualificazione, interventi medi, margine previsto medio delle vinte; li calcola l'API sulle trattative chiuse
// nell'anno (`GET /opportunities/outcomes/summary?year=AAAA`) e la pagina li mostra con il motivo quando mancano. Anno in
// `?anno=AAAA`, anno prima e dopo come link veri; l'elenco delle trattative contate segue la regola comune degli elenchi.
import type { OpportunityOutcomeSummaryResponse } from '@iconweave/contracts';
import { INVOICE_SUMMARY_MAX_YEAR, INVOICE_SUMMARY_MIN_YEAR } from '@iconweave/contracts';
import Link from 'next/link';
import { OutcomeIndicatorsView, OutcomeItemsTable } from '../../../components/opportunity-outcome';
import { buttonClass, Card, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import { apiListQuery, type FilterSpec, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { OUTCOME_YEAR_VALUES, OUTCOMES_BASE } from '../../../lib/outcome-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { CrmTabs } from '../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'CRM · Consuntivi · Iconweave OS' };

const BASE = OUTCOMES_BASE;
const FILTERS: readonly FilterSpec[] = [{ param: 'anno', apiParam: 'year', values: OUTCOME_YEAR_VALUES }];

export default async function OutcomesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  // Nessuna ricerca testuale: l'API non la prevede.
  const params = { ...readListParams(await searchParams, FILTERS), q: '' };
  const retry = listHref(BASE, params);
  const result = await apiGet<OpportunityOutcomeSummaryResponse>(`/opportunities/outcomes/summary${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={retry} />;
  if (result.kind === 'error') {
    return (
      <WorkPage section="crm" header={<PageHeader eyebrow="CRM" title="Consuntivi" meta={<CrmTabs active="consuntivi" />} />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const data = result.data;
  const yearHref = (year: number) => listHref(BASE, params, { filters: { anno: String(year) } });
  const prev = data.year - 1;
  const next = data.year + 1;
  const summary = listPagination(BASE, params, data.total, data.items.length);

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="CRM · calcolato dai dati registrati"
          title={`Consuntivi ${data.year}`}
          meta={
            <>
              <CrmTabs active="consuntivi" />
              <span>Calcolato il {formatDateTime(data.computedAt)}</span>
            </>
          }
          actions={
            <nav className="fin-years" aria-label="Anno dei consuntivi">
              {prev >= INVOICE_SUMMARY_MIN_YEAR && (
                <Link href={yearHref(prev)} className={buttonClass('secondary', 'sm')} aria-label={`Anno precedente: ${prev}`}>
                  <span aria-hidden="true">←</span> {prev}
                </Link>
              )}
              {data.year !== data.currentYear && (
                <Link href={listHref(BASE, params, { filters: { anno: undefined } })} className={buttonClass('ghost', 'sm')}>
                  Anno in corso ({data.currentYear})
                </Link>
              )}
              {next <= INVOICE_SUMMARY_MAX_YEAR && (
                <Link href={yearHref(next)} className={buttonClass('secondary', 'sm')} aria-label={`Anno successivo: ${next}`}>
                  {next} <span aria-hidden="true">→</span>
                </Link>
              )}
            </nav>
          }
        />
      }
    >
      <Card title="Indicatori">
        <OutcomeIndicatorsView summary={data} />
      </Card>
      <Card title="Trattative contate">
        <OutcomeItemsTable summary={data} />
        <Pagination {...summary} />
        <p className="card-note">{data.basis.text}</p>
      </Card>
    </WorkPage>
  );
}
