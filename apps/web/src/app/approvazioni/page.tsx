import type { ApprovalResponse, ApprovalSummaryResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ApprovalStatePill, PlainText } from '../../components/approvals';
import { FilterForm, OperationName } from '../../components/governance';
import { StampIcon } from '../../components/icons';
import { Card, type Column, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { APPROVAL_FILTERS, APPROVAL_STATUS, APPROVAL_STATUS_OPTIONS, readApprovalParams } from '../../lib/approval-labels';
import { type ApiRead, apiGet } from '../../lib/api-data';
import { countLabel, formatDateTime } from '../../lib/format';
import { hasFilters } from '../../lib/governance-params';
import { centsText } from '../../lib/governance-labels';
import { apiListQuery, clearedHref, keepFields, listHref, listPagination, type ListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Approvazioni · Iconweave OS' };

const BASE = '/approvazioni';
/**
 * In cima si mostrano tutte le richieste in attesa e i consensi non ancora usati, fino a 100 per gruppo (non dipende dalla
 * scelta degli elementi per pagina, che vale per l'elenco di tutte le richieste sotto).
 */
const GROUP_LIMIT = 100;

type List = ListResponse<ApprovalResponse>;

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readApprovalParams(await searchParams);
  const filtered = hasFilters(params);
  // Senza filtro: prima le richieste in attesa, poi i consensi dati e non ancora usati (due letture per stato,
  // ciascuna nell'ordine dell'API), poi tutte le richieste a pagine. L'interfaccia non riordina pagine parziali.
  const [result, summary, pending, approved] = await Promise.all([
    apiGet<List>(`/approvals${apiListQuery(params, APPROVAL_FILTERS)}`),
    apiGet<ApprovalSummaryResponse>('/approvals/summary'),
    filtered ? null : apiGet<List>(`/approvals?status=PENDING&limit=${GROUP_LIMIT}&offset=0`),
    filtered ? null : apiGet<List>(`/approvals?status=APPROVED&limit=${GROUP_LIMIT}&offset=0`),
  ]);
  const down = (read: ApiRead<unknown> | null) => read !== null && (read.kind === 'unreachable' || read.kind === 'not-found');
  if (result.kind === 'unreachable' || result.kind === 'not-found' || [summary, pending, approved].some(down)) {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const nothingAtAll = !filtered && result.kind === 'ok' && result.data.total === 0;

  return (
    <WorkPage
      section="approvazioni"
      header={
        <PageHeader
          eyebrow="Consenso del proprietario sulle azioni L2"
          title="Approvazioni"
          meta={
            summary.kind === 'ok' ? (
              <>
                <span>{countLabel(summary.data.pending, 'richiesta in attesa', 'richieste in attesa')}</span>
                <span>{countLabel(summary.data.approvedUsable, 'consenso valido non ancora usato', 'consensi validi non ancora usati')}</span>
              </>
            ) : undefined
          }
        />
      }
    >
      <Notice tone="info">
        Un&apos;azione L2 parte solo con il tuo consenso sul contenuto esatto (la sua impronta), una volta sola. Il consenso vale 48 ore
        dall&apos;approvazione; una richiesta in attesa non scade. Approvare non esegue: l&apos;azione riparte dal worker e il Governor la
        rivaluta. Rifiutate, revocate e scadute non si riusano.
      </Notice>

      {summary.kind === 'error' && <Notice tone="error">{summary.message}</Notice>}

      {nothingAtAll ? (
        <Card>
          <EmptyState icon={<StampIcon size={26} />} title="Nessuna richiesta di consenso">
            Oggi l&apos;unica funzione che produce azioni L2 è l&apos;invio di email: una email scritta dalla scheda di un cliente, di un lead o
            di un fornitore, oppure un sollecito di pagamento, diventa una richiesta qui. Gli eventi del calendario non hanno invitati.
          </EmptyState>
        </Card>
      ) : (
        <>
          {pending && approved && (
            <>
              <Group
                title="In attesa della tua decisione"
                read={pending}
                empty="Nessuna richiesta in attesa."
                caption="Richieste in attesa, dalla più recente"
              />
              <Group
                title="Consensi dati, non ancora usati"
                read={approved}
                empty="Nessun consenso dato in attesa di essere usato."
                caption="Consensi dati e non ancora usati, dal più recente"
                note="Approvata non vuol dire eseguita: l’azione riparte da un lavoro in coda e può ancora essere negata alla rivalutazione. Finché il consenso non è usato puoi revocarlo dalla scheda e, se non è partita, riprovare l’esecuzione."
              />
            </>
          )}

          <Card title={filtered ? `Richieste: ${statusLabel(params.filters.stato)}` : 'Tutte le richieste'}>
            <div className="ui-toolbar">
              <FilterForm
                action={BASE}
                fields={[
                  { name: 'stato', label: 'Stato', allLabel: 'Tutti gli stati', value: params.filters.stato ?? '', options: APPROVAL_STATUS_OPTIONS },
                ]}
                resetHref={clearedHref(BASE, params)}
                active={filtered}
                label="Filtro delle richieste"
                keep={keepFields(params)}
              />
            </div>
            {result.kind === 'error' ? (
              <Notice tone="error">{result.message}</Notice>
            ) : result.data.items.length === 0 ? (
              <EmptyState icon={<StampIcon size={26} />} title={filtered ? 'Nessuna richiesta in questo stato' : 'Nessuna richiesta'}>
                {filtered ? 'Prova a togliere il filtro.' : 'Le richieste compariranno qui quando un agente chiederà un consenso.'}
              </EmptyState>
            ) : (
              <ApprovalTable data={result.data} params={params} />
            )}
          </Card>
        </>
      )}
    </WorkPage>
  );
}

const statusLabel = (value: string | undefined): string =>
  value !== undefined && Object.hasOwn(APPROVAL_STATUS, value) ? APPROVAL_STATUS[value as keyof typeof APPROVAL_STATUS].label.toLowerCase() : '';

function Group({ title, read, empty, caption, note }: { title: string; read: ApiRead<List>; empty: string; caption: string; note?: string }) {
  return (
    <Card title={title} action={read.kind === 'ok' ? <span className="gov-count">{countLabel(read.data.total, 'richiesta', 'richieste')}</span> : undefined}>
      {note && <p className="card-note">{note}</p>}
      {read.kind === 'error' ? (
        <Notice tone="error">{read.message}</Notice>
      ) : read.kind !== 'ok' ? null : read.data.items.length === 0 ? (
        <p className="gov-empty">{empty}</p>
      ) : (
        <>
          <DataTable rows={read.data.items} columns={COLUMNS} rowKey={(approval) => approval.id} caption={caption} />
          {read.data.total > read.data.items.length && (
            <p className="card-note">
              Mostrate le {read.data.items.length} più recenti su {read.data.total}: le altre sono nell&apos;elenco completo qui sotto.
            </p>
          )}
        </>
      )}
    </Card>
  );
}

const COLUMNS: ReadonlyArray<Column<ApprovalResponse>> = [
  {
    header: 'Richiesta',
    primary: true,
    cell: (approval) => (
      <span className="gov-when">
        <Link href={`${BASE}/${encodeURIComponent(approval.id)}`}>{formatDateTime(approval.requestedAt)}</Link>
        <span className="gov-when-kind">Agente {approval.agentKey}</span>
      </span>
    ),
  },
  {
    header: 'Stato',
    cell: (approval) => (
      <span className="gov-when">
        <ApprovalStatePill approval={approval} withReason />
        {approval.status === 'APPROVED' && approval.expiresAt && (
          <span className="gov-when-kind">
            {approval.expiredByTime ? 'Scaduto il' : 'Valido fino al'} {formatDateTime(approval.expiresAt)}
          </span>
        )}
      </span>
    ),
  },
  { header: 'Operazione', cell: (approval) => <OperationName type={approval.operationType} /> },
  {
    header: 'Risorsa e destinatari',
    cell: (approval) => (
      <span className="gov-when">
        {approval.resource === null ? '—' : <PlainText value={approval.resource} />}
        {approval.recipients.length > 0 && (
          <span className="gov-when-kind">
            A <PlainText value={approval.recipients.join(', ')} />
          </span>
        )}
      </span>
    ),
  },
  { header: 'Costo massimo', numeric: true, cell: (approval) => centsText(approval.maxCostCents) },
];

function ApprovalTable({ data, params }: { data: List; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable rows={data.items} columns={COLUMNS} rowKey={(approval) => approval.id} caption="Richieste di consenso, dalla più recente" />
      <Pagination {...summary} />
    </>
  );
}
