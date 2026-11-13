import {
  COMMISSION_KINDS,
  COMMISSION_STATUSES,
  type CommissionAgreementResponse,
  type CommissionResponse,
  type CommissionReviewResponse,
  type CommissionSummaryResponse,
  type ListResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import {
  AnomalyPill,
  CommissionRowsTable,
  CommissionTabs,
  SummaryNote,
  SummaryTable,
} from '../../components/commissions';
import { FilterForm, type FilterField } from '../../components/governance';
import { CommissionIcon } from '../../components/icons';
import { ButtonLink, Card, EmptyState, ItemRow, List, Notice, PageHeader, Pagination, Pill } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { type ApiRead, apiGet } from '../../lib/api-data';
import { ANOMALY, COMMISSION_KIND, COMMISSION_STATE, formatSignedAmount, REVIEW_STATUS } from '../../lib/commission-labels';
import { agentOptions, contractLabels, invoiceLabels, salesAgents } from '../../lib/commission-lookups';
import { COMMISSION_LIST, commissionApiQuery, hasCommissionFilters, readCommissionParams } from '../../lib/commission-params';
import { countLabel, formatAmount, formatDate } from '../../lib/format';
import { listHref, type ListParams, pageSummary, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { RecalcButton } from './recalc-button';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Provvigioni · Iconweave OS' };

const BASE = '/provvigioni';
/** Righe da esaminare mostrate in evidenza; le altre nella pagina «Da esaminare». */
const ATTENTION_SHOWN = 3;

export default async function CommissionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readCommissionParams(await searchParams, COMMISSION_LIST);
  const agentId = params.filters.agente;
  const [rows, summary, reviews, anomalies, agreements, agents] = await Promise.all([
    apiGet<ListResponse<CommissionResponse>>(`/commissions${commissionApiQuery(params, COMMISSION_LIST)}`),
    apiGet<CommissionSummaryResponse>(`/commissions/summary${agentId ? `?supplierId=${encodeURIComponent(agentId)}` : ''}`),
    apiGet<ListResponse<CommissionReviewResponse>>(`/commission-reviews?status=open&limit=${ATTENTION_SHOWN}`),
    apiGet<ListResponse<CommissionResponse>>(`/commissions/anomalies?limit=${ATTENTION_SHOWN}`),
    apiGet<ListResponse<CommissionAgreementResponse>>('/commission-agreements?limit=1'),
    salesAgents(),
  ]);
  const down = (read: ApiRead<unknown>) => read.kind === 'unreachable' || read.kind === 'not-found';
  if ([rows, summary, reviews, anomalies, agreements, agents].some(down)) return <ServiceUnavailable retryHref={BASE} />;
  const attention = (reviews.kind === 'ok' ? reviews.data.total : 0) + (anomalies.kind === 'ok' ? anomalies.data.total : 0);
  const agentList = agents.kind === 'ok' ? agents.data.items : [];
  const noAgreements = agreements.kind === 'ok' && agreements.data.total === 0;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow="Amministrazione · agenti di vendita"
          title="Provvigioni"
          meta={<CommissionTabs active="righe" attention={attention} />}
          actions={
            <>
              <ButtonLink href="/provvigioni/pagamenti/nuovo">Registra un pagamento</ButtonLink>
              <ButtonLink href="/provvigioni/accordi/nuovo" variant="primary">
                Nuovo accordo
              </ButtonLink>
            </>
          }
        />
      }
    >
      {attention > 0 && reviews.kind === 'ok' && anomalies.kind === 'ok' && (
        <Card title="Da esaminare" action={<ButtonLink href="/provvigioni/da-esaminare" size="sm">Apri</ButtonLink>}>
          <p className="card-note">
            {[
              reviews.data.total > 0 ? countLabel(reviews.data.total, 'nota di credito da esaminare', 'note di credito da esaminare') : null,
              anomalies.data.total > 0 ? countLabel(anomalies.data.total, 'riga con un\'anomalia', 'righe con un\'anomalia') : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            . Nessuno storno è automatico: decidi tu, dall&apos;esame della nota di credito.
          </p>
          <List label="Da esaminare">
            {reviews.data.items.map((review) => (
              <ItemRow
                key={review.id}
                title={`Nota di credito ${review.creditNote.number} · ${review.clientName}`}
                detail={
                  <Link href={`/provvigioni/esami/${encodeURIComponent(review.id)}`}>
                    {formatDate(review.creditNote.issueDate)} · imponibile {formatAmount(review.creditNote.netAmount, review.creditNote.currency)}
                  </Link>
                }
                trailing={<Pill tone={REVIEW_STATUS[review.status].tone}>{REVIEW_STATUS[review.status].label}</Pill>}
              />
            ))}
            {anomalies.data.items.map((row) => (
              <ItemRow
                key={row.id}
                title={`${row.supplierName} · ${formatSignedAmount(row.amount, row.currency)}`}
                detail={
                  <Link href={`/provvigioni/${encodeURIComponent(row.id)}`}>
                    {row.anomaly ? ANOMALY[row.anomaly.code].meaning : 'Anomalia'}
                  </Link>
                }
                trailing={<AnomalyPill anomaly={row.anomaly} />}
              />
            ))}
          </List>
        </Card>
      )}

      {noAgreements ? (
        <Card>
          <EmptyState icon={<CommissionIcon size={26} />} title="Nessun accordo provvigionale">
            Senza accordo non matura nulla. Un accordo lega un agente di vendita a un contratto, a un abbonamento venduto o alle
            fatture di un cliente, con la percentuale sull&apos;imponibile oppure un importo fisso.
            {agentList.length === 0 && ' Per ora non c’è nessun agente di vendita tra i fornitori: inseriscilo prima.'}
          </EmptyState>
          <div className="ui-empty-actions">
            {agentList.length === 0 ? (
              <ButtonLink href="/fornitori/nuovo" variant="primary">
                Inserisci un agente di vendita
              </ButtonLink>
            ) : (
              <ButtonLink href="/provvigioni/accordi/nuovo" variant="primary">
                Registra il primo accordo
              </ButtonLink>
            )}
          </div>
        </Card>
      ) : (
        <>
          <Card title={agentId ? 'Riepilogo dell’agente' : 'Riepilogo per agente'}>
            {summary.kind === 'ok' && summary.data.items.length > 0 ? (
              <>
                <SummaryTable items={summary.data.items} caption="Provvigioni per agente e valuta" />
                <SummaryNote />
              </>
            ) : summary.kind === 'error' ? (
              <Notice tone="error">{summary.message}</Notice>
            ) : (
              <p className="card-note">Nessuna riga di maturato finora: gli accordi ci sono, ma nessun fatto è ancora maturato.</p>
            )}
            <RecalcButton />
          </Card>
          <Card title="Righe di maturato e storni">
            <RowsList rows={rows} params={params} agents={agentOptions(agentList)} />
          </Card>
        </>
      )}
    </WorkPage>
  );
}

async function RowsList({
  rows,
  params,
  agents,
}: {
  rows: ApiRead<ListResponse<CommissionResponse>>;
  params: ListParams;
  agents: ReadonlyArray<{ value: string; label: string }>;
}) {
  const fields: FilterField[] = [
    { name: 'agente', label: 'Agente', allLabel: 'Tutti gli agenti', value: params.filters.agente ?? '', options: agents },
    {
      name: 'stato',
      label: 'Stato',
      allLabel: 'Tutti gli stati',
      value: params.filters.stato ?? '',
      options: COMMISSION_STATUSES.map((status) => ({ value: status, label: COMMISSION_STATE[status].filter })),
    },
    {
      name: 'tipo',
      label: 'Tipo',
      allLabel: 'Maturato e storni',
      value: params.filters.tipo ?? '',
      options: COMMISSION_KINDS.map((kind) => ({ value: kind, label: kind === 'accrual' ? 'Solo maturato' : 'Solo storni' })),
    },
    {
      name: 'anomalia',
      label: 'Anomalie',
      allLabel: 'Tutte le righe',
      value: params.filters.anomalia ?? '',
      options: [{ value: 'true', label: 'Solo con anomalia' }],
    },
    { name: 'dal', label: 'Maturate dal', allLabel: '', value: params.filters.dal ?? '', options: [], type: 'date' },
    { name: 'al', label: 'al', allLabel: '', value: params.filters.al ?? '', options: [], type: 'date' },
  ];
  const keep: Record<string, string> = params.filters.accordo ? { accordo: params.filters.accordo } : {};
  const filtered = hasCommissionFilters(params);
  return (
    <>
      <FilterForm action={BASE} fields={fields} resetHref={BASE} active={filtered} label="Filtri delle righe" keep={keep} />
      {params.filters.accordo && (
        <p className="card-note">
          Solo le righe di un accordo: <Link href={`/provvigioni/accordi/${encodeURIComponent(params.filters.accordo)}`}>apri l&apos;accordo</Link>.
        </p>
      )}
      {rows.kind === 'error' ? (
        <Notice tone="error">{rows.message}</Notice>
      ) : rows.kind !== 'ok' ? null : rows.data.items.length === 0 ? (
        <EmptyState icon={<CommissionIcon size={26} />} title={filtered ? 'Nessuna riga trovata' : 'Nessuna riga di maturato'}>
          {filtered
            ? 'Nessuna riga corrisponde ai filtri scelti. Il periodo riguarda la data di maturazione.'
            : 'Le righe nascono dai fatti che rientrano negli accordi: firma del contratto, emissione della fattura, incasso di una rata.'}
        </EmptyState>
      ) : (
        <RowsTable data={rows.data} params={params} />
      )}
    </>
  );
}

async function RowsTable({ data, params }: { data: ListResponse<CommissionResponse>; params: ListParams }) {
  const [invoices, contracts] = await Promise.all([
    invoiceLabels(data.items.map((row) => row.invoiceId)),
    contractLabels(data.items.map((row) => (row.invoiceId === null ? row.contractId : null))),
  ]);
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <CommissionRowsTable rows={data.items} caption="Righe di maturato e storni" names={{ invoices, contracts }} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
      <p className="card-note">
        {COMMISSION_KIND.reversal}: riga collegata a quella stornata, con importo negativo, decisa da te dall&apos;esame di una nota di
        credito. Gli importi li calcola il sistema dagli accordi e dai fatti; nessuna riga si cancella.
      </p>
    </>
  );
}
