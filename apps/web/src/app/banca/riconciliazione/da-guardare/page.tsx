import type {
  InstallmentMatchSituation,
  InvoicePaymentUpdateListResponse,
  InvoicePaymentUpdateResponse,
  ListResponse,
  PaymentMatchInstallmentView,
  PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import { MatchFicRegister } from '../../../../components/fic-payments';
import { createFicPaymentFromMatch } from '../../../fatture/fic-payment-actions';
import { FilterForm } from '../../../../components/governance';
import { BankIcon } from '../../../../components/icons';
import { INSTALLMENT_COLUMNS } from '../../../../components/payment-matches';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { PAYMENT_MATCH_INSTALLMENT_FILTERS } from '../../../../lib/bank-params';
import { formatAmount } from '../../../../lib/format';
import { apiListQuery, clearedHref, keepFields, listPagination, type ListParams, LOOKUP_LIMIT, readListParams, type SearchParams } from '../../../../lib/list-params';
import { latestUpdateByInstallment } from '../../../../lib/fic-payment-labels';
import type { Column } from '../../../../components/ui';
import { INSTALLMENT_SITUATION, OPEN_INSTALLMENT_RULE, reviewSituation } from '../../../../lib/payment-match-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Da guardare · Iconweave OS' };

const BASE = '/banca/riconciliazione/da-guardare';

// Che cosa non torna tra Fatture in Cloud e i movimenti: rate coperte da un movimento ma ancora da pagare in FIC e
// movimenti senza fattura. Le rate pagate in FIC senza movimento sono chiuse, non da riconciliare (Prompt 3): si contano
// a parte nel riepilogo. Il sistema non corregge da solo: una rata pagata in banca si registra su Fatture in Cloud solo
// con il consenso del proprietario (puntata 58).
export default async function PaymentMatchReviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  // Una sola situazione da guardare: un valore diverso nell'indirizzo (anche quello di prima) vale quella.
  const situation: InstallmentMatchSituation = reviewSituation(raw.situazione);
  const params = readListParams({ ...raw, situazione: situation }, PAYMENT_MATCH_INSTALLMENT_FILTERS);
  const { verso } = params.filters;
  const [result, summary, ficActive] = await Promise.all([
    apiGet<ListResponse<PaymentMatchInstallmentView>>(`/payment-matches/installments${apiListQuery(params, PAYMENT_MATCH_INSTALLMENT_FILTERS)}`),
    apiGet<PaymentMatchSummaryResponse>('/payment-matches/summary'),
    // Le richieste ancora attive (in attesa, approvate, in scrittura, incerte): sulla rata niente doppioni.
    situation === 'paid_at_bank_not_in_fic'
      ? apiGet<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?state=active&limit=${LOOKUP_LIMIT}`)
      : Promise.resolve(null),
  ]);
  const activeFic = latestUpdateByInstallment(ficActive?.kind === 'ok' ? ficActive.data.items : []);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const unmatched = summary.kind === 'ok' ? summary.data.movements.filter((row) => row.situation === 'unmatched') : [];
  const info = INSTALLMENT_SITUATION[situation];

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Da guardare"
          back={{ href: '/banca/riconciliazione', label: 'Riconciliazione' }}
          meta={<span>Dove Fatture in Cloud e i movimenti della banca e di PayPal non tornano. Il sistema segnala, non corregge.</span>}
        />
      }
    >
      <Card title="Rate">
        <FilterForm
          action={BASE}
          label="Filtri delle rate"
          active={Boolean(verso)}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'verso',
              label: 'Fatture',
              value: verso ?? '',
              allLabel: 'Emesse e ricevute',
              options: [
                { value: 'issued', label: 'Emesse' },
                { value: 'received', label: 'Ricevute' },
              ],
            },
          ]}
        />
        <p className="ui-form-note">
          {info.label}: {info.text}.
        </p>
        <p className="ui-form-note">
          Le rate pagate in Fatture in Cloud senza movimento non sono qui: sono chiuse, non da riconciliare, e il riepilogo le conta a parte.{' '}
          {OPEN_INSTALLMENT_RULE}
        </p>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title="Niente da guardare">
            Nessuna rata in questa situazione.
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} activeFic={situation === 'paid_at_bank_not_in_fic' ? activeFic : null} />
        )}
      </Card>
      <Card title="Movimenti senza fattura">
        <p className="ui-form-note">
          Entrate e uscite non abbinate a nessuna rata, esclusi i giroconti confermati e le commissioni. Possono essere spese senza fattura, incassi da
          chiarire o rate ancora da abbinare: si abbinano a mano dalla scheda del movimento.
        </p>
        {summary.kind !== 'ok' ? (
          <Notice tone="error">Il conteggio dei movimenti non si legge in questo momento.</Notice>
        ) : unmatched.length === 0 ? (
          <p className="ui-form-note">Nessun movimento senza fattura.</p>
        ) : (
          <ul className="ui-list">
            {unmatched.map((row) => (
              <li key={row.direction}>
                {row.direction === 'incoming' ? 'Entrate' : 'Uscite'}: {row.count}, per {formatAmount(row.amount.replace(/^-/, ''), 'EUR')}
              </li>
            ))}
          </ul>
        )}
        <ButtonLink href="/banca/movimenti?abbinamento=unmatched">Vedi i movimenti senza fattura</ButtonLink>
      </Card>
    </WorkPage>
  );
}

function ListBody({
  data,
  params,
  activeFic,
}: {
  data: ListResponse<PaymentMatchInstallmentView>;
  params: ListParams;
  /** Solo per «pagata in banca, non in Fatture in Cloud»: le richieste attive per rata, e il comando di registrazione. */
  activeFic: Map<string, InvoicePaymentUpdateResponse> | null;
}) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const columns: ReadonlyArray<Column<PaymentMatchInstallmentView>> = activeFic
    ? [
        ...INSTALLMENT_COLUMNS,
        {
          header: 'Fatture in Cloud',
          cell: (row) => (
            <MatchFicRegister
              installment={row}
              active={activeFic.get(row.installmentId) ?? null}
              action={createFicPaymentFromMatch.bind(null, row.invoiceId, row.installmentId)}
            />
          ),
        },
      ]
    : INSTALLMENT_COLUMNS;
  return (
    <>
      <DataTable caption="Rate da guardare" rows={data.items} columns={columns} rowKey={(row) => row.installmentId} />
      <Pagination {...summary} />
    </>
  );
}
