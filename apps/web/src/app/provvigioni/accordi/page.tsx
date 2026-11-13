import {
  COMMISSION_AGREEMENT_STATUSES,
  COMMISSION_SCOPES,
  type CommissionAgreementResponse,
  type ListResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { CommissionTabs } from '../../../components/commissions';
import { FilterForm, type FilterField } from '../../../components/governance';
import { CommissionIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataTable, EmptyState, Notice, PageHeader, Pagination, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { AGREEMENT_STATUS, COMMISSION_BASE, COMMISSION_SCOPE, measureText } from '../../../lib/commission-labels';
import { agentOptions, agreementObjects, salesAgents } from '../../../lib/commission-lookups';
import { AGREEMENT_LIST, commissionApiQuery, hasCommissionFilters, readCommissionParams } from '../../../lib/commission-params';
import { formatDate } from '../../../lib/format';
import { listHref, type ListParams, pageSummary, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Accordi provvigionali · Iconweave OS' };

const BASE = '/provvigioni/accordi';

export default async function AgreementsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readCommissionParams(await searchParams, AGREEMENT_LIST);
  const [result, agents] = await Promise.all([
    apiGet<ListResponse<CommissionAgreementResponse>>(`/commission-agreements${commissionApiQuery(params, AGREEMENT_LIST)}`),
    salesAgents(),
  ]);
  const down = (read: ApiRead<unknown>) => read.kind === 'unreachable' || read.kind === 'not-found';
  if (down(result) || down(agents)) return <ServiceUnavailable retryHref={BASE} />;
  const agentList = agents.kind === 'ok' ? agents.data.items : [];
  const activeAgents = agentList.filter((agent) => agent.status === 'active');
  const filtered = hasCommissionFilters(params);
  const fields: FilterField[] = [
    { name: 'agente', label: 'Agente', allLabel: 'Tutti gli agenti', value: params.filters.agente ?? '', options: agentOptions(agentList) },
    {
      name: 'ambito',
      label: 'Ambito',
      allLabel: 'Tutti gli ambiti',
      value: params.filters.ambito ?? '',
      options: COMMISSION_SCOPES.map((scope) => ({ value: scope, label: COMMISSION_SCOPE[scope].label })),
    },
    {
      name: 'stato',
      label: 'Stato',
      allLabel: 'Attivi e chiusi',
      value: params.filters.stato ?? '',
      options: COMMISSION_AGREEMENT_STATUSES.map((status) => ({ value: status, label: AGREEMENT_STATUS[status].filter })),
    },
  ];
  const newHref = params.filters.agente ? `${BASE}/nuovo?agente=${encodeURIComponent(params.filters.agente)}` : `${BASE}/nuovo`;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow="Provvigioni"
          title="Accordi"
          meta={<CommissionTabs active="accordi" />}
          actions={
            activeAgents.length > 0 ? (
              <ButtonLink href={newHref} variant="primary">
                Nuovo accordo
              </ButtonLink>
            ) : undefined
          }
        />
      }
    >
      {activeAgents.length === 0 && (
        <Card title="Nessun agente di vendita attivo">
          <p className="card-note">
            Un accordo lega un agente di vendita, cioè un fornitore di tipo «agente di vendita» (una persona, non un agente AI), a
            ciò su cui matura la provvigione. Oggi tra i fornitori non c&apos;è nessun agente di vendita attivo: inseriscilo, poi
            torna qui.
          </p>
          <div className="ui-button-row">
            <ButtonLink href="/fornitori/nuovo" variant="primary">
              Inserisci un agente di vendita
            </ButtonLink>
            <ButtonLink href="/fornitori">Vai ai fornitori</ButtonLink>
          </div>
        </Card>
      )}
      <Card>
        <FilterForm action={BASE} fields={fields} resetHref={BASE} active={filtered} label="Filtri degli accordi" />
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.kind !== 'ok' ? null : result.data.items.length === 0 ? (
          <EmptyState icon={<CommissionIcon size={26} />} title={filtered ? 'Nessun accordo trovato' : 'Nessun accordo'}>
            {filtered
              ? 'Nessun accordo corrisponde ai filtri scelti.'
              : 'Senza accordo non matura nulla. Un accordo dice su che cosa matura la provvigione di un agente, quando e quanto.'}
          </EmptyState>
        ) : (
          <AgreementsTable data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

async function AgreementsTable({ data, params }: { data: ListResponse<CommissionAgreementResponse>; params: ListParams }) {
  const objects = await agreementObjects(data.items);
  const columns: ReadonlyArray<Column<CommissionAgreementResponse>> = [
    {
      header: 'Accordo',
      primary: true,
      cell: (agreement) => (
        <span className="ui-cell-stack">
          <Link href={`${BASE}/${encodeURIComponent(agreement.id)}`} className="ui-row-link">
            {agreement.supplierName}
          </Link>
          <span className="inv-tags">
            <Pill tone={AGREEMENT_STATUS[agreement.status].tone}>{AGREEMENT_STATUS[agreement.status].label}</Pill>
          </span>
        </span>
      ),
    },
    {
      header: 'Su',
      cell: (agreement) => {
        const object = objects.get(agreement.id);
        return (
          <span className="ui-cell-stack">
            <span>{COMMISSION_SCOPE[agreement.scope].label}</span>
            {object && <Link href={object.href}>{object.label}</Link>}
          </span>
        );
      },
    },
    { header: 'Matura', cell: (agreement) => COMMISSION_BASE[agreement.base].label },
    { header: 'Misura', cell: (agreement) => measureText(agreement) },
    {
      header: 'Validità',
      cell: (agreement) => `dal ${formatDate(agreement.validFrom)}${agreement.validTo ? ` al ${formatDate(agreement.validTo)}` : ', senza scadenza'}`,
    },
  ];
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable caption="Accordi provvigionali" rows={data.items} columns={columns} rowKey={(agreement) => agreement.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
