import type {
  CommissionAgreementResponse,
  CommissionSummaryResponse,
  InvoiceListResponse,
  ListResponse,
  OpportunityResponse,
  SubscriptionResponse,
  SupplierResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, SubmitButton } from '../../../components/form';
import { SummaryNote, SummaryTable } from '../../../components/commissions';
import { CounterpartyInvoices, counterpartyInvoicesQuery } from '../../../components/invoice-table';
import { BadgeIcon, CommissionIcon, FunnelIcon, PlusIcon, RepeatIcon, SupplierIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataList, DataTable, EmptyState, IconTile, Notice, PageHeader, Pill } from '../../../components/ui';
import { contactEmailWithReason, FicEmailChoiceCard } from '../../../components/fic-email';
import { CounterpartyEmails } from '../../../components/outbound-emails';
import { WorkPage } from '../../../components/work-page';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { OPPORTUNITY_STAGE, outcomeMessage, SUPPLIER_KIND, SUPPLIER_STATUS } from '../../../lib/crm-labels';
import { SUBSCRIPTION_PERIOD, SUBSCRIPTION_STATUS } from '../../../lib/accounting-labels';
import { countLabel, formatAmount, formatDate, formatDay, formatOptionalAmount } from '../../../lib/format';
import { ficEmailOutcome } from '../../../lib/fic-email-labels';
import type { SearchParams } from '../../../lib/list-params';
import { clientNames } from '../../../lib/lookups';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { chooseFicEmail } from '../../clienti/fic-email-actions';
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
  const { esito } = await searchParams;
  const outcome = outcomeMessage(esito);
  const emailOutcome = ficEmailOutcome(esito);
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
      {emailOutcome && <Notice tone={emailOutcome.tone}>{emailOutcome.text}</Notice>}
      <div className="grid">
        <FicEmailChoiceCard contact={supplier} action={chooseFicEmail.bind(null, 'fornitori', supplier.id, 'scheda')} />
        <Card title="Dati" className="span-5">
          <div className="ui-card-lead">
            <IconTile tone={agent ? 'pink' : 'blue'} size="lg">
              {agent ? <BadgeIcon size={26} /> : <SupplierIcon size={26} />}
            </IconTile>
            <p className="card-note">
              {agent
                ? 'Agente umano di vendita: procura clienti, può essere collegato alle trattative e matura provvigioni secondo i suoi accordi. Non è un agente AI e non ha accesso al sistema.'
                : 'Fornitore di beni o servizi.'}
            </p>
          </div>
          <DataList
            items={[
              { label: 'Partita IVA', value: supplier.vatNumber },
              { label: 'Codice fiscale', value: supplier.taxCode },
              { label: 'Email', value: contactEmailWithReason(supplier, supplier.ficSupplierId !== null) },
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
        {agent && (
          <Card
            title="Provvigioni"
            className="span-12"
            action={
              <div className="ui-button-row">
                <ButtonLink href={`/provvigioni/accordi?agente=${encodeURIComponent(supplier.id)}`} size="sm">
                  Accordi
                </ButtonLink>
                <ButtonLink href={`/provvigioni?agente=${encodeURIComponent(supplier.id)}`} size="sm">
                  Maturato
                </ButtonLink>
                <ButtonLink href={`/provvigioni/pagamenti?agente=${encodeURIComponent(supplier.id)}`} size="sm">
                  Pagamenti
                </ButtonLink>
              </div>
            }
          >
            <AgentCommissions agentId={supplier.id} active={supplier.status === 'active'} />
          </Card>
        )}
        <SubscriptionsCard supplierId={supplier.id} agent={agent} active={supplier.status === 'active'} />
        <Card title="Fatture" className="span-12">
          <SupplierInvoices supplierId={supplier.id} />
        </Card>
        <Card title="Email" className="span-12">
          <CounterpartyEmails kind="fornitore" id={supplier.id} />
        </Card>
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

/** Provvigioni dell'agente: totali per valuta calcolati dall'API e accordi attivi. */
async function AgentCommissions({ agentId, active }: { agentId: string; active: boolean }) {
  const id = encodeURIComponent(agentId);
  const [summary, agreements] = await Promise.all([
    apiGet<CommissionSummaryResponse>(`/commissions/summary?supplierId=${id}`),
    apiGet<ListResponse<CommissionAgreementResponse>>(`/commission-agreements?supplierId=${id}&status=active&limit=1`),
  ]);
  if (summary.kind !== 'ok' || agreements.kind !== 'ok') return <Notice tone="error">Provvigioni non disponibili: servizio non raggiungibile.</Notice>;
  const newAgreement = active ? (
    <ButtonLink href={`/provvigioni/accordi/nuovo?agente=${id}`} variant="primary" size="sm">
      <PlusIcon size={16} /> Nuovo accordo
    </ButtonLink>
  ) : null;
  if (summary.data.items.length === 0) {
    return (
      <>
        <EmptyState icon={<CommissionIcon size={26} />} title={agreements.data.total === 0 ? 'Nessun accordo attivo' : 'Nessuna riga di maturato'}>
          {agreements.data.total === 0
            ? 'Senza accordo non matura nulla: l’accordo dice su che cosa matura la provvigione dell’agente, quando e quanto.'
            : `${countLabel(agreements.data.total, 'accordo attivo', 'accordi attivi')}: nessun fatto è ancora maturato.`}
        </EmptyState>
        {newAgreement && <div className="ui-empty-actions">{newAgreement}</div>}
      </>
    );
  }
  return (
    <>
      <p className="card-note">{countLabel(agreements.data.total, 'accordo attivo', 'accordi attivi')}.</p>
      <SummaryTable items={summary.data.items} caption="Provvigioni dell'agente per valuta" />
      <SummaryNote />
      {newAgreement && <div className="ui-button-row">{newAgreement}</div>}
    </>
  );
}

/** Fatture ricevute dal fornitore (anche da un agente di vendita): le più recenti, con i totali di tutte (dall'API). */
async function SupplierInvoices({ supplierId }: { supplierId: string }) {
  const result = await apiGet<InvoiceListResponse>(counterpartyInvoicesQuery('supplier', supplierId));
  return <CounterpartyInvoices kind="supplier" id={supplierId} result={result} />;
}

/**
 * Abbonamenti acquistati: sempre per un fornitore; per un agente di vendita solo se ne ha (per esempio un fornitore
 * reso agente: gli abbonamenti restano e la scheda li mostra ancora).
 */
async function SubscriptionsCard({ supplierId, agent, active }: { supplierId: string; agent: boolean; active: boolean }) {
  const result = await apiGet<ListResponse<SubscriptionResponse>>(`/subscriptions?supplierId=${encodeURIComponent(supplierId)}&limit=${OPPORTUNITY_LIMIT}`);
  if (agent && (result.kind !== 'ok' || result.data.items.length === 0)) return null;
  return (
    <Card
      title="Abbonamenti acquistati"
      className={agent ? 'span-12' : 'span-7'}
      action={
        active ? (
          <ButtonLink href={`/abbonamenti/nuovo?verso=purchased&fornitore=${encodeURIComponent(supplierId)}`} size="sm">
            <PlusIcon size={16} /> Nuovo abbonamento
          </ButtonLink>
        ) : undefined
      }
    >
      <SupplierSubscriptions result={result} />
    </Card>
  );
}

function SupplierSubscriptions({ result }: { result: ApiRead<ListResponse<SubscriptionResponse>> }) {
  if (result.kind !== 'ok') return <Notice tone="error">Abbonamenti non disponibili: servizio non raggiungibile.</Notice>;
  if (result.data.items.length === 0) {
    return (
      <EmptyState icon={<RepeatIcon size={26} />} title="Nessun abbonamento">
        I servizi che paghi periodicamente a questo fornitore compaiono qui, con il prossimo rinnovo.
      </EmptyState>
    );
  }
  const columns: ReadonlyArray<Column<SubscriptionResponse>> = [
    {
      header: 'Servizio',
      primary: true,
      cell: (s) => (
        <Link href={`/abbonamenti/${s.id}`} className="ui-row-link">
          {s.serviceName}
        </Link>
      ),
    },
    { header: 'Canone', numeric: true, cell: (s) => `${formatAmount(s.amount, s.currency)} · ${SUBSCRIPTION_PERIOD[s.period].toLowerCase()}` },
    { header: 'Prossimo rinnovo', cell: (s) => (s.status === 'cancelled' ? '—' : formatDate(s.nextRenewalOn)) },
    { header: 'Stato', cell: (s) => <Pill tone={SUBSCRIPTION_STATUS[s.status].tone}>{SUBSCRIPTION_STATUS[s.status].label}</Pill> },
  ];
  return <DataTable caption="Abbonamenti acquistati dal fornitore" rows={result.data.items} columns={columns} rowKey={(s) => s.id} />;
}
