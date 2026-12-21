import type { BankAccountResponse, ListResponse, PaymentMatchProposalListResponse, PaymentMatchSummaryResponse } from '@iconweave/contracts';
import { BankCoverageBanner } from '../../../components/bank-coverage';
import { FilterForm } from '../../../components/governance';
import { BankIcon } from '../../../components/icons';
import { ProposalSelection } from '../../../components/payment-match-batch';
import { MatchSummary, matchProposalColumns, proposalRowClass } from '../../../components/payment-matches';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getBankCoverage } from '../../../lib/bank-coverage-data';
import { accountLabel } from '../../../lib/bank-labels';
import { paymentMatchProposalFilters } from '../../../lib/bank-params';
import { PAYMENT_MATCH_CONFIDENCES } from '@iconweave/contracts';
import Link from 'next/link';
import { apiListQuery, clearedHref, keepFields, listHref, LOOKUP_LIMIT, listPagination, type ListParams, readListParams, type SearchParams } from '../../../lib/list-params';
import { batchLabels, batchProposalOf } from '../../../lib/payment-match-forms';
import { exclusionsText, MATCH_CONFIDENCE, MATCH_NOTE, matchOutcome, sureMeaning } from '../../../lib/payment-match-labels';
import { confirmPaymentMatchBatch, discardPaymentMatchBatch } from './actions';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Riconciliazione · Iconweave OS' };

const BASE = '/banca/riconciliazione';

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

// Riconciliazione delle rate delle fatture con i movimenti (puntata 57): riepilogo, proposte del codice con «Conferma»
// e «Scarta», filtri per verso, conto e periodo. Ogni conferma è del proprietario; Fatture in Cloud non cambia.
export default async function PaymentMatchesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = paymentMatchProposalFilters(raw);
  const params = readListParams(raw, filters);
  const { verso, conto, dal, al, grado } = params.filters;
  const [proposals, summary, accounts, coverage] = await Promise.all([
    apiGet<PaymentMatchProposalListResponse>(`/payment-matches/proposals${apiListQuery(params, filters)}`),
    apiGet<PaymentMatchSummaryResponse>('/payment-matches/summary'),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
    getBankCoverage(),
  ]);
  if (proposals.kind === 'unreachable' || proposals.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const outcome = matchOutcome(first(raw.esito));

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Riconciliazione"
          back={{ href: '/banca', label: 'Banca' }}
          meta={<span>Rate delle fatture e movimenti della banca e di PayPal: il codice propone, tu confermi.</span>}
          actions={
            <>
              <ButtonLink href={`${BASE}/da-guardare`}>Da guardare</ButtonLink>
              <ButtonLink href={`${BASE}/abbinamenti`}>Abbinamenti</ButtonLink>
              <ButtonLink href="/banca/movimenti?abbinamento=unmatched">Movimenti senza fattura</ButtonLink>
            </>
          }
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <BankCoverageBanner coverage={coverage} area="matches" />
      <Notice tone="info">{MATCH_NOTE}</Notice>
      <Card title="Riepilogo">
        {summary.kind === 'ok' ? <MatchSummary summary={summary.data} /> : <Notice tone="error">Il riepilogo non si legge in questo momento.</Notice>}
      </Card>
      <Card title="Proposte">
        <FilterForm
          action={BASE}
          label="Filtri delle proposte"
          active={Boolean(verso || conto || dal || al || grado)}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'verso',
              label: 'Fatture',
              value: verso ?? '',
              allLabel: 'Emesse e ricevute',
              options: [
                { value: 'issued', label: 'Emesse (incassi)' },
                { value: 'received', label: 'Ricevute (pagamenti)' },
              ],
            },
            {
              name: 'conto',
              label: 'Conto',
              value: conto ?? '',
              allLabel: 'Tutti i conti',
              options: accountList.map((account) => ({ value: account.id, label: accountLabel(account) })),
            },
            { name: 'dal', label: 'Movimenti dal giorno', value: dal ?? '', allLabel: '', options: [], type: 'date' },
            { name: 'al', label: 'Movimenti al giorno', value: al ?? '', allLabel: '', options: [], type: 'date' },
            {
              name: 'grado',
              label: 'Grado',
              value: grado ?? '',
              allLabel: 'Tutti i gradi',
              options: PAYMENT_MATCH_CONFIDENCES.map((value) => ({ value, label: MATCH_CONFIDENCE[value].filterLabel })),
            },
          ]}
        />
        {proposals.kind === 'error' ? (
          <Notice tone="error">{proposals.message}</Notice>
        ) : (
          <ProposalArea data={proposals.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

/**
 * Proposte con la selezione in blocco: la selezione resta montata anche quando l'elenco si svuota (dopo aver confermato
 * tutto), così l'esito riga per riga si legge ancora.
 */
function ProposalArea({ data, params }: { data: PaymentMatchProposalListResponse; params: ListParams }) {
  const items = data.items.map(batchProposalOf);
  const labels = batchLabels(items);
  return (
    <ProposalSelection items={items} confirmAction={confirmPaymentMatchBatch.bind(null, labels)} discardAction={discardPaymentMatchBatch.bind(null, labels)}>
      <ConfidenceCounts data={data} params={params} />
      <ExcludedCounts data={data} />
      {data.items.length === 0 ? (
        <EmptyState icon={<BankIcon size={26} />} title="Nessuna proposta">
          {params.filters.grado
            ? 'Nessuna proposta di questo grado con i filtri scelti.'
            : `Nessun movimento con lo stesso importo di una rata aperta, nel verso giusto, entro ${data.maxDays} giorni. Le proposte compaiono dopo aver caricato gli estratti e importato le fatture; un movimento si può anche abbinare a mano dalla sua scheda.`}
        </EmptyState>
      ) : (
        <ProposalBody data={data} params={params} />
      )}
    </ProposalSelection>
  );
}

/** Proposte non nate per motivo (il movimento cita un'altra fattura, o precede l'emissione), con gli stessi filtri. */
function ExcludedCounts({ data }: { data: PaymentMatchProposalListResponse }) {
  const text = exclusionsText(data.excludedByReason);
  return text ? <p className="ui-form-note">{text}</p> : null;
}

/** Quante proposte per grado (con gli altri filtri), ciascuna con il collegamento al filtro. */
function ConfidenceCounts({ data, params }: { data: PaymentMatchProposalListResponse; params: ListParams }) {
  return (
    <p className="ui-form-note bank-confidence-counts">
      {PAYMENT_MATCH_CONFIDENCES.map((value, index) => (
        <span key={value}>
          {index > 0 && ' · '}
          {params.filters.grado === value ? (
            <strong>
              {MATCH_CONFIDENCE[value].filterLabel}: {data.byConfidence[value]}
            </strong>
          ) : (
            <Link href={listHref(BASE, params, { filters: { grado: value } })} className="ui-row-link">
              {MATCH_CONFIDENCE[value].filterLabel}: {data.byConfidence[value]}
            </Link>
          )}
        </span>
      ))}
    </p>
  );
}

function ProposalBody({ data, params }: { data: PaymentMatchProposalListResponse; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <p className="ui-form-note">{sureMeaning(data.nearDays)}</p>
      <p className="ui-form-note">
        Ordinate dalla più probabile: date vicine, nome della controparte, numero della fattura nella causale. Distanza massima {data.maxDays} giorni
        (valore proposto); due proposte con punteggi entro {data.ambiguityMargin} punti sullo stesso movimento o sulla stessa rata sono «da scegliere».
        Prima le sicure, poi le probabili, poi quelle da scegliere.
      </p>
      {data.truncated && (
        <Notice tone="info">Ci sono molti movimenti o rate aperti: qui solo i più recenti. Filtra per conto, verso o periodo per vedere gli altri.</Notice>
      )}
      <DataTable
        caption="Proposte di abbinamento"
        rows={data.items}
        columns={matchProposalColumns({ selection: true, commands: true })}
        rowKey={(row) => row.key}
        rowClassName={proposalRowClass}
      />
      <Pagination {...summary} />
    </>
  );
}
