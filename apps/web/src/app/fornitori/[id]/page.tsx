import type { ListResponse, OpportunityResponse, SupplierResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '../../../components/form';
import { BadgeIcon, FunnelIcon, SupplierIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataList, DataTable, EmptyState, IconTile, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { OPPORTUNITY_STAGE, outcomeMessage, SUPPLIER_KIND, SUPPLIER_STATUS } from '../../../lib/crm-labels';
import { formatDay, formatOptionalAmount } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { clientNames } from '../../../lib/lookups';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { setSupplierStatus } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fornitore · Iconweave OS' };

const OPPORTUNITY_LIMIT = 20;

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/fornitori/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<SupplierResponse>(`/suppliers/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const supplier = result.data;
  const agent = supplier.kind === 'sales_agent';
  const outcome = outcomeMessage((await searchParams).esito);
  const target = supplier.status === 'active' ? 'inactive' : 'active';

  return (
    <WorkPage
      section="fornitori"
      header={
        <PageHeader
          eyebrow={SUPPLIER_KIND[supplier.kind].label}
          title={supplier.name}
          back={{ href: '/fornitori', label: 'Fornitori' }}
          meta={
            <>
              <Pill tone={SUPPLIER_KIND[supplier.kind].tone}>{SUPPLIER_KIND[supplier.kind].label}</Pill>
              <Pill tone={SUPPLIER_STATUS[supplier.status].tone}>{SUPPLIER_STATUS[supplier.status].label}</Pill>
            </>
          }
          actions={
            <>
              <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink>
              <ActionForm action={setSupplierStatus.bind(null, supplier.id)} label={target === 'inactive' ? 'Disattiva' : 'Riattiva'} className="ui-inline-form">
                <input type="hidden" name="status" value={target} />
                <SubmitButton variant="ghost" pendingLabel="Attendi…">
                  {target === 'inactive' ? 'Disattiva' : 'Riattiva'}
                </SubmitButton>
              </ActionForm>
            </>
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Dati" className="span-5">
          <div className="ui-card-lead">
            <IconTile tone={agent ? 'pink' : 'blue'} size="lg">
              {agent ? <BadgeIcon size={26} /> : <SupplierIcon size={26} />}
            </IconTile>
            <p className="card-note">
              {agent
                ? 'Agente umano di vendita: procura clienti e può essere collegato alle trattative. Non è un agente AI e non ha accesso al sistema.'
                : 'Fornitore di beni o servizi.'}
            </p>
          </div>
          <DataList
            items={[
              { label: 'Partita IVA', value: supplier.vatNumber },
              { label: 'Codice fiscale', value: supplier.taxCode },
              { label: 'Email', value: supplier.email && <a href={`mailto:${supplier.email}`}>{supplier.email}</a> },
              { label: 'Telefono', value: supplier.phone && <a href={`tel:${supplier.phone}`}>{supplier.phone}</a> },
              { label: 'Inserito il', value: formatDay(supplier.createdAt) },
            ]}
          />
        </Card>
        {agent && (
          <Card title="Trattative seguite" className="span-7">
            <AgentOpportunities agentId={supplier.id} />
          </Card>
        )}
      </div>
    </WorkPage>
  );
}

async function AgentOpportunities({ agentId }: { agentId: string }) {
  const result = await apiGet<ListResponse<OpportunityResponse>>(`/opportunities?salesAgentId=${encodeURIComponent(agentId)}&limit=${OPPORTUNITY_LIMIT}`);
  if (result.kind !== 'ok') return <Notice tone="error">Trattative non disponibili: servizio non raggiungibile.</Notice>;
  if (result.data.items.length === 0) {
    return (
      <EmptyState icon={<FunnelIcon size={26} />} title="Nessuna trattativa">
        Le trattative a cui è collegato l&apos;agente compaiono qui.
      </EmptyState>
    );
  }
  const names = await clientNames(result.data.items.map((o) => o.clientId));
  const columns: ReadonlyArray<Column<OpportunityResponse>> = [
    {
      header: 'Trattativa',
      primary: true,
      cell: (o) => (
        <Link href={`/crm/trattative/${o.id}`} className="ui-row-link">
          {o.title}
        </Link>
      ),
    },
    { header: 'Cliente', cell: (o) => names.get(o.clientId) ?? '—' },
    { header: 'Fase', cell: (o) => <Pill tone={OPPORTUNITY_STAGE[o.stage].tone}>{OPPORTUNITY_STAGE[o.stage].label}</Pill> },
    { header: 'Valore stimato', numeric: true, cell: (o) => formatOptionalAmount(o.estimatedValue, o.currency) },
  ];
  return <DataTable caption="Trattative dell'agente" rows={result.data.items} columns={columns} rowKey={(o) => o.id} />;
}
