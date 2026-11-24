import type { InstallmentMatchSituation, ListResponse, PaymentMatchInstallmentView, PaymentMatchSummaryResponse } from '@iconweave/contracts';
import { FilterForm } from '../../../../components/governance';
import { BankIcon } from '../../../../components/icons';
import { INSTALLMENT_COLUMNS } from '../../../../components/payment-matches';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { PAYMENT_MATCH_INSTALLMENT_FILTERS } from '../../../../lib/bank-params';
import { formatAmount } from '../../../../lib/format';
import { apiListQuery, clearedHref, keepFields, listPagination, type ListParams, readListParams, type SearchParams } from '../../../../lib/list-params';
import { INSTALLMENT_SITUATION, INSTALLMENT_SITUATIONS_TO_REVIEW, reviewSituation } from '../../../../lib/payment-match-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Da guardare · Iconweave OS' };

const BASE = '/banca/riconciliazione/da-guardare';

// Che cosa non torna tra Fatture in Cloud e i movimenti: rate pagate in FIC senza movimento, rate coperte da un
// movimento ma ancora da pagare in FIC, movimenti senza fattura. Il sistema non scrive su Fatture in Cloud.
export default async function PaymentMatchReviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  // Una sola situazione per volta, tra quelle da guardare; senza scelta la prima.
  const situation: InstallmentMatchSituation = reviewSituation(raw.situazione);
  const params = readListParams({ ...raw, situazione: situation }, PAYMENT_MATCH_INSTALLMENT_FILTERS);
  const { verso } = params.filters;
  const [result, summary] = await Promise.all([
    apiGet<ListResponse<PaymentMatchInstallmentView>>(`/payment-matches/installments${apiListQuery(params, PAYMENT_MATCH_INSTALLMENT_FILTERS)}`),
    apiGet<PaymentMatchSummaryResponse>('/payment-matches/summary'),
  ]);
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
          active={Boolean(verso) || situation !== INSTALLMENT_SITUATIONS_TO_REVIEW[0]}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'situazione',
              label: 'Situazione',
              value: situation === INSTALLMENT_SITUATIONS_TO_REVIEW[0] ? '' : situation,
              allLabel: 'Pagate in FIC, senza movimento',
              options: INSTALLMENT_SITUATIONS_TO_REVIEW.slice(1).map((value) => ({ value, label: INSTALLMENT_SITUATION[value].label })),
            },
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
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title="Niente da guardare">
            Nessuna rata in questa situazione.
          </EmptyState>
        ) : (
          <ListBody data={result.data} params={params} />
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

function ListBody({ data, params }: { data: ListResponse<PaymentMatchInstallmentView>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Rate da guardare" rows={data.items} columns={INSTALLMENT_COLUMNS} rowKey={(row) => row.installmentId} />
      <Pagination {...summary} />
    </>
  );
}
