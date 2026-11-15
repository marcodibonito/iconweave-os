import { type CommissionResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FilterForm } from '../../../../components/governance';
import { CommissionIcon } from '../../../../components/icons';
import { ButtonLink, Card, EmptyState, FilterLinks, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiToday } from '../../../../lib/accounting-lookups';
import { apiGet } from '../../../../lib/api-data';
import { isPositive } from '../../../../lib/commission-labels';
import { agentInvoiceChoices, agentOptions, contractLabels, invoiceLabels, salesAgents } from '../../../../lib/commission-lookups';
import { formatDate } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { createPayment } from '../../actions';
import type { PickRow } from '../../pick-rows';
import { PaymentForm } from './payment-form';
import { LOOKUP_LIMIT } from '../../../../lib/list-params';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Registra un pagamento · Iconweave OS' };

const BASE = '/provvigioni/pagamenti/nuovo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

export default async function NewPaymentPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const agentParam = first(search.agente).trim().toLowerCase();
  const currencyParam = first(search.valuta).trim().toUpperCase();
  const agents = await salesAgents();
  if (agents.kind === 'unreachable' || agents.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const agentList = agents.kind === 'ok' ? agents.data.items : [];
  const agent = UUID.test(agentParam) ? agentList.find((item) => item.id === agentParam) : undefined;
  const header = <PageHeader eyebrow="Provvigioni · pagamenti" title="Registra un pagamento" back={{ href: '/provvigioni/pagamenti', label: 'Pagamenti' }} />;

  return (
    <WorkPage section="provvigioni" header={header}>
      <Notice tone="info">
        Il sistema registra, non paga: il pagamento a un agente lo esegui tu fuori dal sistema. Qui ne prendi nota dopo, con la
        prova, e le righe coperte passano a pagate.
      </Notice>
      <Card title="Agente">
        {agents.kind === 'error' ? (
          <Notice tone="error">{agents.message}</Notice>
        ) : agentList.length === 0 ? (
          <>
            <EmptyState icon={<CommissionIcon size={26} />} title="Nessun agente di vendita">
              I pagamenti delle provvigioni sono di agenti di vendita: fornitori di tipo «agente di vendita». Oggi non ce n&apos;è
              nessuno.
            </EmptyState>
            <div className="ui-empty-actions">
              <ButtonLink href="/fornitori/nuovo" variant="primary">
                Inserisci un agente di vendita
              </ButtonLink>
            </div>
          </>
        ) : (
          <FilterForm
            action={BASE}
            label="Scelta dell'agente"
            resetHref={BASE}
            active={false}
            fields={[{ name: 'agente', label: 'Agente di vendita', allLabel: 'Scegli l’agente', value: agent?.id ?? '', options: agentOptions(agentList) }]}
          />
        )}
      </Card>
      {agent && <AgentPayment agentId={agent.id} agentName={agent.name} currencyParam={currencyParam} />}
    </WorkPage>
  );
}

async function AgentPayment({ agentId, agentName, currencyParam }: { agentId: string; agentName: string; currencyParam: string }) {
  const [rows, invoices, today] = await Promise.all([
    apiGet<ListResponse<CommissionResponse>>(`/commissions?supplierId=${encodeURIComponent(agentId)}&status=payable&kind=accrual&limit=${LOOKUP_LIMIT}`),
    agentInvoiceChoices(agentId),
    apiToday(),
  ]);
  if (rows.kind !== 'ok') {
    return (
      <Card title="Righe liquidabili">
        <Notice tone="error">{rows.kind === 'error' ? rows.message : 'Righe non disponibili: servizio non raggiungibile.'}</Notice>
      </Card>
    );
  }
  // si coprono le righe liquidabili con un residuo da pagare
  const payable = rows.data.items.filter((row) => isPositive(row.residual));
  const currencies = [...new Set(payable.map((row) => row.currency))].sort();
  const currency = currencies.includes(currencyParam) ? currencyParam : (currencies[0] ?? 'EUR');
  const inCurrency = payable.filter((row) => row.currency === currency);
  if (inCurrency.length === 0) {
    return (
      <Card title="Righe liquidabili">
        <EmptyState icon={<CommissionIcon size={26} />} title={`Nessuna riga liquidabile per ${agentName}`}>
          Si registra un pagamento solo su righe liquidabili. Sul fatturato una riga diventa liquidabile quando la fattura è saldata
          per intero; sull&apos;incassato lo è subito; sul valore del contratto la dichiari liquidabile tu dalla scheda della riga.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href={`/provvigioni?agente=${encodeURIComponent(agentId)}`}>Righe dell&apos;agente</ButtonLink>
        </div>
      </Card>
    );
  }
  const [invoiceNames, contractNames] = await Promise.all([
    invoiceLabels(inCurrency.map((row) => row.invoiceId)),
    contractLabels(inCurrency.map((row) => (row.invoiceId === null ? row.contractId : null))),
  ]);
  const pickRows: PickRow[] = inCurrency.map((row) => ({
    id: row.id,
    title: `Maturato del ${formatDate(row.accruedOn)}`,
    detail:
      row.invoiceId !== null
        ? (invoiceNames.get(row.invoiceId) ?? 'Fattura')
        : row.contractId !== null
          ? `Contratto ${contractNames.get(row.contractId) ?? ''}`.trim()
          : 'Origine non disponibile',
    max: row.residual,
    maxLabel: 'residuo',
    currency: row.currency,
  }));
  const invoicesHint = invoices.unreachable
    ? 'Elenco non disponibile: servizio non raggiungibile.'
    : invoices.options.length === 0
      ? "Nessuna fattura ricevuta da quest'agente tra quelle importate da Fatture in Cloud: si può registrare senza."
      : 'Facoltativo: la fattura ricevuta dall’agente per queste provvigioni.';
  return (
    <Card title={`Pagamento a ${agentName}`}>
      {currencies.length > 1 && (
        <FilterLinks
          label="Valuta delle righe"
          items={currencies.map((value) => ({
            label: value,
            href: `${BASE}?agente=${encodeURIComponent(agentId)}&valuta=${encodeURIComponent(value)}`,
            active: value === currency,
          }))}
        />
      )}
      {rows.data.total > rows.data.items.length && (
        <p className="card-note">Mostrate le prime {rows.data.items.length} righe liquidabili di {rows.data.total}.</p>
      )}
      <PaymentForm
        action={createPayment}
        agentId={agentId}
        agentName={agentName}
        currency={currency}
        rows={pickRows}
        invoices={invoices.options}
        invoicesHint={invoicesHint}
        today={today}
        cancelHref="/provvigioni/pagamenti"
      />
      <p className="card-note">
        Le righe si aprono nella loro scheda dalla pagina <Link href={`/provvigioni?agente=${encodeURIComponent(agentId)}&stato=payable`}>Maturato</Link>.
      </p>
    </Card>
  );
}
