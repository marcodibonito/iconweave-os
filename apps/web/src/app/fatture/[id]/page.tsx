import {
  type ContractResponse,
  type FicPaymentAccountsResponse,
  type InvoiceDetailResponse,
  type InvoicePaymentUpdateListResponse,
  type InvoicePaymentResponse,
  type ListResponse,
  type SubscriptionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DocumentAmount } from '../../../components/amount';
import { DeadlineItem, DeadlineList } from '../../../components/deadlines';
import { ActionForm, FormActions, type Option, SelectField, SubmitButton } from '../../../components/form';
import { DeadlineIcon, InvoiceIcon } from '../../../components/icons';
import { DocumentTypePill, MissingPill, PaymentStatusPill } from '../../../components/invoices';
import { InstallmentReconciliation } from '../../../components/payment-matches';
import { InstallmentFicActions } from '../../../components/fic-payments';
import { latestUpdateByInstallment } from '../../../lib/fic-payment-labels';
import { createFicPaymentFromMatch, createFicPaymentUpdate } from '../fic-payment-actions';
import { invoiceMatchNote } from '../../../lib/payment-match-labels';
import { ButtonLink, Card, type Column, DataList, DataTable, EmptyState, Notice, PageHeader, Pill } from '../../../components/ui';
import { InvoiceCategory } from '../../../components/expenses';
import { WorkPage } from '../../../components/work-page';
import { CONTRACT_STATUS, SUBSCRIPTION_STATUS } from '../../../lib/accounting-labels';
import { apiToday } from '../../../lib/accounting-lookups';
import { apiGet } from '../../../lib/api-data';
import { formatAmount, formatDate, formatDay } from '../../../lib/format';
import {
  counterpartyOf,
  CREDIT_NOTE_NOTE,
  DOCUMENT_TYPE,
  documentLabel,
  installmentLabel,
  REVERSED_NOTE,
  sameAmount,
} from '../../../lib/invoice-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { linkInvoice } from '../actions';
import { LOOKUP_LIMIT } from '../../../lib/list-params';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Fattura · Iconweave OS' };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/fatture/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<InvoiceDetailResponse>(`/invoices/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const invoice = result.data;
  const [today, ficUpdates, ficAccounts] = await Promise.all([
    apiToday(),
    apiGet<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?invoiceId=${encodeURIComponent(invoice.id)}&limit=${LOOKUP_LIMIT}`),
    apiGet<FicPaymentAccountsResponse>('/fic/payment-accounts'),
  ]);
  const latestFic = latestUpdateByInstallment(ficUpdates.kind === 'ok' ? ficUpdates.data.items : []);
  const issued = invoice.direction === 'issued';
  const creditNote = invoice.documentType === 'credit_note';
  const party = counterpartyOf(invoice);
  const valid = invoice.payments.filter((payment) => payment.removedAt === null && payment.status !== 'reversed');
  const excluded = invoice.payments.filter((payment) => payment.removedAt !== null || payment.status === 'reversed');
  const deadlines = invoice.payments.flatMap((payment) => payment.deadlines);
  // Riconciliazione: perché le rate non si abbinano (documento stornato, non più presente, rate già pagate in FIC).
  const documentReversed = invoice.payments.some((payment) => payment.removedAt === null && payment.status === 'reversed');
  const matchNote = invoiceMatchNote({
    documentReversed,
    documentMissing: invoice.missingSince !== null,
    openCount: valid.filter((payment) => payment.reconciliation.open).length,
    paidCount: valid.filter((payment) => payment.status === 'paid').length,
  });
  const listHref = issued ? '/fatture' : '/fatture?verso=received';
  // Importi del documento: le note di credito con il segno meno e in rosso, come nell'elenco (lib/invoice-amounts.ts).
  const money = (amount: string) => <DocumentAmount amount={amount} currency={invoice.currency} documentType={invoice.documentType} />;

  return (
    <WorkPage
      section="fatture"
      header={
        <PageHeader
          eyebrow={`${documentLabel(invoice.direction, invoice.documentType)} · da Fatture in Cloud`}
          title={`${DOCUMENT_TYPE[invoice.documentType].label} ${invoice.number}`}
          back={{ href: listHref, label: issued ? 'Fatture emesse' : 'Fatture ricevute' }}
          meta={
            <>
              <DocumentTypePill type={invoice.documentType} />
              {!creditNote && <PaymentStatusPill invoice={invoice} />}
              <MissingPill since={invoice.missingSince} />
              {party && <Link href={party.href}>{party.name}</Link>}
              <span>{formatDate(invoice.issueDate, 'long')}</span>
            </>
          }
        />
      }
    >
      {invoice.missingSince !== null && (
        <Notice tone="info">
          Dal {formatDay(invoice.missingSince)} Fatture in Cloud non restituisce più questo documento: qui resta com&apos;era
          all&apos;ultima lettura, non cancellato. Controlla in Fatture in Cloud se è stato eliminato o spostato.
        </Notice>
      )}
      {creditNote && <Notice tone="info">{CREDIT_NOTE_NOTE}</Notice>}
      <div className="grid">
        <Card title="Documento" className="span-5">
          <DataList
            items={[
              { label: 'Tipo', value: documentLabel(invoice.direction, invoice.documentType) },
              { label: 'Numero', value: invoice.number },
              { label: 'Data', value: formatDate(invoice.issueDate, 'long') },
              {
                label: party?.label ?? (issued ? 'Cliente' : 'Fornitore'),
                value: party && (
                  <span className="ui-cell-stack">
                    <Link href={party.href}>{party.name}</Link>
                    {party.createdByImport && (
                      <span className="ui-item-detail">Anagrafica creata dall&apos;importazione: da controllare.</span>
                    )}
                  </span>
                ),
              },
              { label: 'Partita IVA', value: (invoice.client ?? invoice.supplier)?.vatNumber ?? null },
              ...(issued ? [] : [{ label: 'Categoria', value: <InvoiceCategory category={invoice.category} /> }]),
              { label: 'Imponibile', value: money(invoice.netAmount) },
              { label: 'IVA', value: money(invoice.vatAmount) },
              { label: 'Totale documento', value: money(invoice.totalAmount) },
              { label: 'Identificativo in Fatture in Cloud', value: invoice.ficDocumentId },
              { label: 'Importato il', value: formatDay(invoice.importedAt) },
              { label: 'Aggiornato il', value: formatDay(invoice.updatedAt) },
            ]}
          />
        </Card>

        <Card title="Saldo" className="span-7" action={<PaymentStatusPill invoice={invoice} />}>
          <DataList
            items={[
              { label: 'Totale documento', value: money(invoice.totalAmount) },
              { label: 'Dovuto', value: money(invoice.dueAmount) },
              { label: issued ? 'Incassato' : 'Pagato', value: money(invoice.paidAmount) },
              { label: 'Residuo', value: money(invoice.openAmount) },
              { label: 'Prossima scadenza', value: formatDate(invoice.nextDueDate, 'long') },
              { label: issued ? 'Ultimo incasso' : 'Ultimo pagamento', value: formatDate(invoice.lastPaidOn, 'long') },
              { label: 'Ultima scadenza tra le rate', value: formatDate(invoice.dueDate, 'long') },
            ]}
          />
          {!sameAmount(invoice.dueAmount, invoice.totalAmount) && (
            <p className="card-note">
              {invoice.paymentStatus === 'reversed'
                ? 'Dovuto e totale del documento sono diversi: il documento è stornato, quindi il dovuto è zero.'
                : 'Dovuto e totale del documento sono diversi: il dovuto è la somma delle rate valide registrate in Fatture in Cloud.'}
            </p>
          )}
          <p className="card-note">
            Dovuto, {issued ? 'incassato' : 'pagato'}, residuo e stato li calcola il sistema dalle rate valide (non rimosse, non
            stornate); senza nessuna rata il dovuto è il totale, con tutte le rate stornate il documento è «Stornata» e il
            dovuto è zero.
          </p>
          {invoice.paymentStatus === 'reversed' && <p className="card-note">{REVERSED_NOTE}</p>}
        </Card>

        <Card title="Rate" className="span-12">
          {invoice.payments.length === 0 ? (
            <EmptyState icon={<InvoiceIcon size={26} />} title="Nessuna rata">
              Fatture in Cloud non ha restituito rate per questo documento.
            </EmptyState>
          ) : (
            <>
              {valid.length > 0 ? (
                <PaymentsTable payments={valid} direction={invoice.direction} caption="Rate valide" />
              ) : (
                <p className="card-note">Nessuna rata valida: le rate sono tutte rimosse o stornate.</p>
              )}
              {excluded.length > 0 && (
                <section className="inv-excluded" aria-labelledby="rate-escluse">
                  <h3 id="rate-escluse" className="ui-step-title">
                    Rate rimosse o stornate
                  </h3>
                  <p className="card-note">Non entrano nel saldo. Restano visibili: una rata non si cancella mai.</p>
                  <PaymentsTable payments={excluded} direction={invoice.direction} caption="Rate rimosse o stornate" excluded />
                </section>
              )}
            </>
          )}
        </Card>

        {(valid.length > 0 || documentReversed) && (
          <Card
            title="Riconciliazione"
            id="riconciliazione"
            className="span-12"
            action={
              <ButtonLink href="/banca/riconciliazione" size="sm">
                Riconciliazione
              </ButtonLink>
            }
          >
            <p className="card-note">
              Movimenti della banca e di PayPal abbinati da te alle rate. Una rata coperta da un movimento resta come la dice Fatture in Cloud: abbinare non
              scrive là; per segnarla pagata anche in Fatture in Cloud serve una richiesta con il tuo consenso (qui sotto). Si abbinano solo le rate ancora aperte: da pagare in Fatture in Cloud, di un documento presente e non stornato.
            </p>
            {matchNote && <Notice tone="info">{matchNote}</Notice>}
            {valid.length > 0 && (
            <DataTable
              caption="Rate e movimenti abbinati"
              rows={valid}
              rowKey={(payment) => payment.id}
              columns={[
                { header: 'Rata', primary: true, cell: (payment) => `${formatAmount(payment.amount, payment.currency)} · ${formatDate(payment.dueDate, 'long')}` },
                { header: 'Movimenti', cell: (payment) => <InstallmentReconciliation reconciliation={payment.reconciliation} currency={payment.currency} /> },
              ]}
            />
            )}
          </Card>
        )}

        {valid.length > 0 && (
          <Card title="Fatture in Cloud" id="fatture-in-cloud" className="span-12">
            <p className="card-note">
              {issued ? 'Un incasso già avvenuto' : 'Un pagamento già avvenuto'} o lo storno di una rata si registrano su Fatture in Cloud solo con il tuo
              consenso: prepari la richiesta qui, la approvi dalla sua scheda, poi la scrive il worker. Il sistema non esegue pagamenti, non emette note di
              credito e non annulla un incasso; la rata qui cambia solo quando Fatture in Cloud conferma.
            </p>
            {(ficUpdates.kind !== 'ok' || ficAccounts.kind !== 'ok') && (
              <Notice tone="error">Le richieste o i conti di Fatture in Cloud non si leggono in questo momento: i comandi qui sotto potrebbero non essere aggiornati.</Notice>
            )}
            <DataTable
              caption="Rate e registrazione su Fatture in Cloud"
              rows={valid}
              rowKey={(payment) => payment.id}
              columns={[
                { header: 'Rata', primary: true, cell: (payment) => `${formatAmount(payment.amount, payment.currency)} · ${formatDate(payment.dueDate, 'long')}` },
                {
                  header: 'Fatture in Cloud',
                  cell: (payment) => (
                    <InstallmentFicActions
                      direction={invoice.direction}
                      invoiceNumber={invoice.number}
                      payment={payment}
                      accounts={ficAccounts.kind === 'ok' ? ficAccounts.data.accounts : []}
                      latest={latestFic.get(payment.id) ?? null}
                      today={today}
                      create={createFicPaymentUpdate}
                      fromMatch={createFicPaymentFromMatch.bind(null, invoice.id, payment.id)}
                    />
                  ),
                },
              ]}
            />
          </Card>
        )}

        <Card
          title="Scadenze generate"
          className="span-7"
          action={
            <ButtonLink href={`/scadenze?tipo=${issued ? 'invoice_collection' : 'supplier_payment'}`} size="sm">
              Scadenzario
            </ButtonLink>
          }
        >
          {deadlines.length === 0 ? (
            <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
              Le scadenze nascono dalle rate con una data di scadenza.
            </EmptyState>
          ) : (
            <DeadlineList label="Scadenze delle rate">
              {deadlines.map((deadline) => (
                <DeadlineItem key={deadline.id} deadline={deadline} today={today} compact />
              ))}
            </DeadlineList>
          )}
        </Card>

        <Card title="Collegamento" className="span-5">
          <LinkSection invoice={invoice} />
        </Card>
      </div>
    </WorkPage>
  );
}

function PaymentsTable({
  payments,
  direction,
  caption,
  excluded = false,
}: {
  payments: readonly InvoicePaymentResponse[];
  direction: InvoiceDetailResponse['direction'];
  caption: string;
  excluded?: boolean;
}) {
  const columns: ReadonlyArray<Column<InvoicePaymentResponse>> = [
    { header: 'Scadenza', primary: true, cell: (payment) => formatDate(payment.dueDate, 'long') },
    {
      header: 'Importo',
      numeric: true,
      cell: (payment) => (
        <span className={payment.removedAt !== null || payment.status === 'reversed' ? 'inv-void' : undefined}>
          {formatAmount(payment.amount, payment.currency)}
        </span>
      ),
    },
    {
      header: 'Stato',
      cell: (payment) => {
        const label = installmentLabel(payment, direction);
        return <Pill tone={label.tone}>{label.label}</Pill>;
      },
    },
    { header: direction === 'issued' ? 'Incassata il' : 'Pagata il', cell: (payment) => formatDate(payment.paidOn) },
    { header: 'Metodo', cell: (payment) => payment.method ?? '—' },
    ...(excluded ? [{ header: 'Rimossa il', cell: (payment: InvoicePaymentResponse) => formatDay(payment.removedAt) }] : []),
  ];
  return <DataTable caption={caption} rows={payments} columns={columns} rowKey={(payment) => payment.id} />;
}

/**
 * L'unica modifica ammessa: contratto (solo per le emesse, dello stesso cliente) e abbonamento (venduto allo stesso
 * cliente o acquistato dallo stesso fornitore). La coerenza la controlla l'API; qui si propongono solo scelte adatte.
 */
async function LinkSection({ invoice }: { invoice: InvoiceDetailResponse }) {
  const issued = invoice.direction === 'issued';
  const current = (
    <DataList
      items={[
        ...(issued
          ? [
              {
                label: 'Contratto',
                value: invoice.contract && (
                  <Link href={`/contratti/${encodeURIComponent(invoice.contract.id)}`}>
                    {invoice.contract.code} — {invoice.contract.title}
                  </Link>
                ),
              },
            ]
          : []),
        {
          label: 'Abbonamento',
          value: invoice.subscription && (
            <Link href={`/abbonamenti/${encodeURIComponent(invoice.subscription.id)}`}>{invoice.subscription.serviceName}</Link>
          ),
        },
      ]}
    />
  );
  const partyId = issued ? invoice.client?.id : invoice.supplier?.id;
  if (!partyId) {
    return (
      <>
        {current}
        <p className="card-note">
          Il documento non ha {issued ? 'un cliente' : 'un fornitore'} collegato: non si può collegare a un contratto o a un abbonamento.
        </p>
      </>
    );
  }
  const party = encodeURIComponent(partyId);
  const [contracts, subscriptions] = await Promise.all([
    issued ? apiGet<ListResponse<ContractResponse>>(`/contracts?clientId=${party}&limit=${LOOKUP_LIMIT}`) : Promise.resolve(null),
    apiGet<ListResponse<SubscriptionResponse>>(
      issued ? `/subscriptions?direction=sold&clientId=${party}&limit=${LOOKUP_LIMIT}` : `/subscriptions?direction=purchased&supplierId=${party}&limit=${LOOKUP_LIMIT}`,
    ),
  ]);
  if ((contracts && contracts.kind !== 'ok') || subscriptions.kind !== 'ok') {
    return (
      <>
        {current}
        <Notice tone="error">Contratti e abbonamenti non disponibili: servizio non raggiungibile. Riprova più tardi.</Notice>
      </>
    );
  }
  const contractOptions: Option[] =
    contracts && contracts.kind === 'ok'
      ? contracts.data.items.map((c) => ({ value: c.id, label: `${c.code} — ${c.title} (${CONTRACT_STATUS[c.status].label.toLowerCase()})` }))
      : [];
  if (invoice.contract && !contractOptions.some((option) => option.value === invoice.contract?.id)) {
    contractOptions.unshift({ value: invoice.contract.id, label: `${invoice.contract.code} — ${invoice.contract.title}` });
  }
  const subscriptionOptions: Option[] = subscriptions.data.items.map((s) => ({
    value: s.id,
    label: `${s.serviceName} (${SUBSCRIPTION_STATUS[s.status].label.toLowerCase()})`,
  }));
  if (invoice.subscription && !subscriptionOptions.some((option) => option.value === invoice.subscription?.id)) {
    subscriptionOptions.unshift({ value: invoice.subscription.id, label: invoice.subscription.serviceName });
  }
  const truncated =
    (contracts?.kind === 'ok' && contracts.data.total > contracts.data.items.length) || subscriptions.data.total > subscriptions.data.items.length;

  return (
    <>
      {current}
      {/* La chiave cambia con il collegamento salvato: il modulo riparte dai valori nuovi (il reset dopo l'invio
          riporterebbe le scelte a quelle di prima). */}
      <ActionForm
        key={`${invoice.contractId ?? ''}:${invoice.subscriptionId ?? ''}`}
        action={linkInvoice.bind(null, invoice.id)}
        spec="invoiceLink"
        label="Collegamento della fattura"
      >
        {issued && (
          <SelectField
            name="contractId"
            label="Contratto"
            wide
            options={contractOptions}
            placeholder="Nessun contratto"
            defaultValue={invoice.contractId}
            hint={contractOptions.length === 0 ? 'Il cliente non ha contratti registrati.' : 'Solo i contratti del cliente della fattura.'}
          />
        )}
        <SelectField
          name="subscriptionId"
          label="Abbonamento"
          wide
          options={subscriptionOptions}
          placeholder="Nessun abbonamento"
          defaultValue={invoice.subscriptionId}
          hint={
            subscriptionOptions.length === 0
              ? issued
                ? 'Il cliente non ha abbonamenti venduti.'
                : 'Il fornitore non ha abbonamenti acquistati.'
              : issued
                ? 'Solo gli abbonamenti venduti al cliente della fattura.'
                : 'Solo gli abbonamenti acquistati dal fornitore della fattura.'
          }
        />
        {truncated && <p className="ui-hint">Elenco limitato ai primi {LOOKUP_LIMIT}.</p>}
        <FormActions>
          <SubmitButton>Salva il collegamento</SubmitButton>
        </FormActions>
      </ActionForm>
      <p className="card-note">
        È l&apos;unica modifica ammessa: importi, numero, date e rate restano quelli di Fatture in Cloud, e l&apos;importazione non
        tocca il collegamento.
      </p>
    </>
  );
}
