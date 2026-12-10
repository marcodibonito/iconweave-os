// Riscontro dell'audit sui rapporti del CEO completati negli ultimi 30 giorni (puntata 79): discordanze aperte in cima,
// filtro `?esito=`, stessi conteggi dell'evidenza «Affermazioni del CEO riscontrate» di G4. Sola lettura.
import { CEO_CLAIM_FILTERS, type CeoClaimReviewListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ClaimReviewsTable } from '../../../components/ceo-claims';
import { ReportIcon } from '../../../components/icons';
import { LiveTopics } from '../../../components/live-updates';
import { Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { REPORTS_HREF } from '../../../lib/agent-report-labels';
import { apiGet } from '../../../lib/api-data';
import { CLAIM_CLOSING_NOTE, CLAIM_FILTER, CLAIM_FILTER_LABEL, CLAIM_LIMITS_NOTE, CLAIM_REVIEWS_HREF, claimCountsText } from '../../../lib/ceo-claims-labels';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Riscontri del CEO · Rapporti · Iconweave OS' };

const BASE = CLAIM_REVIEWS_HREF;
const FILTERS = [CLAIM_FILTER];

export default async function ClaimReviewsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  params.q = '';
  const result = await apiGet<CeoClaimReviewListResponse>(`/agent-reports/claim-reviews${apiListQuery(params, FILTERS)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const active = params.filters[CLAIM_FILTER.param];

  return (
    <WorkPage
      section="rapporti"
      header={<PageHeader eyebrow="Giornata · Rapporti · calcolato dai dati registrati" title="Riscontri del CEO" back={{ href: REPORTS_HREF, label: 'Rapporti' }} />}
    >
      <LiveTopics topics={['reports']} />
      <Card title="Affermazioni del CEO e dati inviati">
        <p className="card-note">
          Per ogni rapporto del CEO completato: i dati inviati sono ancora quelli, i numeri citati si trovano nei dati, nessuna azione è
          affermata; per il rapporto della sera anche i consensi ricontati dall’audit. {CLAIM_LIMITS_NOTE}
        </p>
        <p className="card-note">
          {CLAIM_CLOSING_NOTE} Gli stessi conteggi sono l’evidenza «Affermazioni del CEO riscontrate» del{' '}
          <Link href="/impostazioni/gate/G4">gate G4</Link>.
        </p>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <>
            <Notice tone="info">{claimCountsText(result.data.counts, result.data.days)}</Notice>
            <div className="ui-toolbar">
              <FilterLinks
                label="Filtra per esito"
                items={[
                  { label: 'Tutti', href: listHref(BASE, params, { filters: { [CLAIM_FILTER.param]: undefined } }), active: !active },
                  ...CEO_CLAIM_FILTERS.map((value) => ({
                    label: CLAIM_FILTER_LABEL[value],
                    href: listHref(BASE, params, { filters: { [CLAIM_FILTER.param]: value } }),
                    active: active === value,
                  })),
                ]}
              />
            </div>
            {result.data.items.length === 0 ? (
              <EmptyState icon={<ReportIcon size={22} />} title={active ? 'Nessun rapporto con questo esito' : 'Nessun rapporto da riscontrare'}>
                {active ? 'Togli il filtro per vedere gli altri.' : 'Qui compaiono i rapporti del CEO completati.'}
              </EmptyState>
            ) : (
              <ClaimReviewsTable items={result.data.items} />
            )}
            <Pagination {...listPagination(BASE, params, result.data.total, result.data.items.length)} />
          </>
        )}
      </Card>
    </WorkPage>
  );
}
