import type { BankAccountResponse, ListResponse, PaymentMatchProposalListResponse, PaymentMatchSummaryResponse } from '@iconweave/contracts';
import { FilterForm } from '../../../components/governance';
import { BankIcon } from '../../../components/icons';
import { MatchSummary, matchProposalColumns } from '../../../components/payment-matches';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { accountLabel } from '../../../lib/bank-labels';
import { paymentMatchProposalFilters } from '../../../lib/bank-params';
import { apiListQuery, clearedHref, keepFields, LOOKUP_LIMIT, listPagination, type ListParams, readListParams, type SearchParams } from '../../../lib/list-params';
import { MATCH_NOTE, matchOutcome } from '../../../lib/payment-match-labels';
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
  const { verso, conto, dal, al } = params.filters;
  const [proposals, summary, accounts] = await Promise.all([
    apiGet<PaymentMatchProposalListResponse>(`/payment-matches/proposals${apiListQuery(params, filters)}`),
    apiGet<PaymentMatchSummaryResponse>('/payment-matches/summary'),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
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
      <Notice tone="info">{MATCH_NOTE}</Notice>
      <Card title="Riepilogo">
        {summary.kind === 'ok' ? <MatchSummary summary={summary.data} /> : <Notice tone="error">Il riepilogo non si legge in questo momento.</Notice>}
      </Card>
      <Card title="Proposte">
        <FilterForm
          action={BASE}
          label="Filtri delle proposte"
          active={Boolean(verso || conto || dal || al)}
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
          ]}
        />
        {proposals.kind === 'error' ? (
          <Notice tone="error">{proposals.message}</Notice>
        ) : proposals.data.items.length === 0 ? (
          <EmptyState icon={<BankIcon size={26} />} title="Nessuna proposta">
            Nessun movimento con lo stesso importo di una rata aperta, nel verso giusto, entro {proposals.data.maxDays} giorni. Le proposte compaiono dopo
            aver caricato gli estratti e importato le fatture; un movimento si può anche abbinare a mano dalla sua scheda.
          </EmptyState>
        ) : (
          <ProposalBody data={proposals.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function ProposalBody({ data, params }: { data: PaymentMatchProposalListResponse; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <p className="ui-form-note">
        Ordinate dalla più probabile: date vicine, nome della controparte, numero della fattura nella causale. Distanza massima {data.maxDays} giorni
        (valore proposto); due proposte con punteggi entro {data.ambiguityMargin} punti sullo stesso movimento o sulla stessa rata sono «da scegliere».
      </p>
      {data.truncated && (
        <Notice tone="info">Ci sono molti movimenti o rate aperti: qui solo i più recenti. Filtra per conto, verso o periodo per vedere gli altri.</Notice>
      )}
      <DataTable caption="Proposte di abbinamento" rows={data.items} columns={matchProposalColumns(true)} rowKey={(row) => row.key} />
      <Pagination {...summary} />
    </>
  );
}
