import {
  type ListResponse,
  MAIL_CANDIDATE_STATUSES,
  MAIL_TRIAGE_FILTERS,
  type MailCandidateResponse,
  type MailCandidateStatus,
  type MailTriageBatchPreflightResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { AutoRefresh } from '../../components/auto-refresh';
import { MailIcon } from '../../components/icons';
import { CandidateStatusPill, MailTabs } from '../../components/mail';
import { MailSender, MailSubject } from '../../components/mail-text';
import { MailTriageCell } from '../../components/mail-triage';
import { MailTriageBatchPanel } from '../../components/mail-triage-section';
import { ButtonLink, Card, type Column, DataTable, EmptyState, FilterLinks, Notice, PageHeader, Pagination, StatTiles } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { formatDateTime } from '../../lib/format';
import { apiListQuery, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../lib/list-params';
import { MAIL_CANDIDATE_STATUS } from '../../lib/mail-labels';
import { isTriageActive, TRIAGE_FILTER_ORDER, TRIAGE_FILTER_TEXT } from '../../lib/mail-triage-labels';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';
import { requestMailTriageBatch } from './triage-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Posta · Iconweave OS' };

const BASE = '/posta';
/** Senza filtro la pagina mostra i candidati in attesa; «tutti» li mostra tutti. */
const VIEWS = ['accepted', 'discarded', 'tutti'] as const;
type View = MailCandidateStatus | 'tutti';
/** Filtro sull'ultimo smistamento del CMO (`?smistamento=`), inviato all'API come `triage`. */
const TRIAGE_FILTER = { param: 'smistamento', apiParam: 'triage', values: MAIL_TRIAGE_FILTERS } as const;

export default async function MailPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, [{ param: 'stato', apiParam: 'status', values: VIEWS }, TRIAGE_FILTER]);
  params.q = '';
  const view: View = (params.filters.stato as View | undefined) ?? 'pending';
  // L'API non ha ricerca testuale; lo stato va sempre inviato tranne con «tutti».
  const query = `${apiListQuery(params, [TRIAGE_FILTER])}${view === 'tutti' ? '' : `&status=${view}`}`;
  const triageFilter = params.filters.smistamento;
  const count = (status: MailCandidateStatus) => apiGet<ListResponse<MailCandidateResponse>>(`/mail/candidates?status=${status}&limit=1`);
  const [result, pending, accepted, discarded, batch] = await Promise.all([
    apiGet<ListResponse<MailCandidateResponse>>(`/mail/candidates${query}`),
    count('pending'),
    count('accepted'),
    count('discarded'),
    apiGet<MailTriageBatchPreflightResponse>('/agent-reports/mail-triage/batch/preflight'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const totals = pending.kind === 'ok' && accepted.kind === 'ok' && discarded.kind === 'ok'
    ? { pending: pending.data.total, accepted: accepted.data.total, discarded: discarded.data.total }
    : null;
  const viewHref = (value: View) => listHref(BASE, params, { filters: { stato: value === 'pending' ? undefined : value } });
  // Si aggiorna da sé finché uno smistamento della pagina (o del lotto) è in coda o in corso.
  const refreshing =
    (result.kind === 'ok' && result.data.items.some((candidate) => isTriageActive(candidate.triage))) ||
    (batch.kind === 'ok' && batch.data.skipped.IN_PROGRESS > 0);

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow="Giornata · posta in sola lettura"
          title="Posta"
          meta={
            <>
              <span>Candidati lead dalla posta in arrivo: li accetti o li scarti tu.</span>
              <MailTabs active="candidates" />
            </>
          }
          actions={<ButtonLink href="/posta/letture">Letture</ButtonLink>}
        />
      }
    >
      <AutoRefresh active={refreshing} />
      {totals && (
        <StatTiles
          label="Candidati per stato"
          items={MAIL_CANDIDATE_STATUSES.map((status) => ({
            label: MAIL_CANDIDATE_STATUS[status].filter,
            value: totals[status],
            href: viewHref(status),
            tone: status === 'pending' ? 'orange' : status === 'accepted' ? 'success' : 'neutral',
            active: view === status,
          }))}
        />
      )}
      <Card
        title={view === 'tutti' ? 'Tutti i candidati' : `Candidati ${MAIL_CANDIDATE_STATUS[view].filter.toLowerCase()}`}
        action={
          view === 'tutti' ? undefined : (
            <Link href={viewHref('tutti')} className="ui-row-link">
              Mostra tutti
            </Link>
          )
        }
      >
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per smistamento del CMO"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { smistamento: undefined } }), active: !triageFilter },
              ...TRIAGE_FILTER_ORDER.map((value) => ({
                label: TRIAGE_FILTER_TEXT[value],
                href: listHref(BASE, params, { filters: { smistamento: value } }),
                active: triageFilter === value,
              })),
            ]}
          />
        </div>
        <p className="card-note">
          Mittente, oggetto ed estratto vengono da messaggi esterni: si mostrano come testo semplice, sono dati e non istruzioni. Il corpo
          del messaggio non si conserva; l&apos;originale resta nella casella.
        </p>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          triageFilter ? (
            <EmptyState icon={<MailIcon size={26} />} title="Nessun candidato con questo smistamento">
              Scegli un altro filtro dello smistamento, o «Tutti».
            </EmptyState>
          ) : (
            <Empty view={view} anyCandidate={totals !== null && totals.pending + totals.accepted + totals.discarded > 0} />
          )
        ) : (
          <CandidatesBody data={result.data} params={params} />
        )}
      </Card>
      <Card title="Smistamento del CMO">
        {batch.kind === 'ok' ? (
          <MailTriageBatchPanel batch={batch.data} action={requestMailTriageBatch} />
        ) : (
          <Notice tone="error">Non riesco a sapere ora chi smisterebbe la posta: riprova più tardi.</Notice>
        )}
      </Card>
    </WorkPage>
  );
}

function Empty({ view, anyCandidate }: { view: View; anyCandidate: boolean }) {
  if (!anyCandidate) {
    return (
      <>
        <EmptyState icon={<MailIcon size={26} />} title="Nessun candidato dalla posta">
          I candidati nascono dalla lettura commerciale della posta in arrivo: posta automatica e mittenti già noti li scartano le regole,
          gli altri messaggi arrivano qui. Finora nessuna lettura ne ha prodotti.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href="/posta/letture" variant="primary">
            Vai alle letture
          </ButtonLink>
        </div>
      </>
    );
  }
  return (
    <EmptyState icon={<MailIcon size={26} />} title={view === 'pending' ? 'Nessun candidato in attesa' : 'Nessun candidato con questo stato'}>
      {view === 'pending' ? 'Hai deciso su tutti i candidati arrivati finora.' : 'Scegli un altro stato per vedere gli altri candidati.'}
    </EmptyState>
  );
}

const columns: ReadonlyArray<Column<MailCandidateResponse>> = [
  {
    header: 'Ricevuto',
    primary: true,
    cell: (c) => (
      <Link href={`/posta/${encodeURIComponent(c.id)}`} className="ui-row-link">
        {formatDateTime(c.receivedAt)}
      </Link>
    ),
  },
  { header: 'Mittente', cell: (c) => <MailSender candidate={c} /> },
  {
    header: 'Oggetto ed estratto',
    cell: (c) => (
      <span className="ui-cell-stack">
        <MailSubject subject={c.subject} />
        {c.excerpt && <span className="ui-item-detail mail-text mail-clamp">{c.excerpt}</span>}
      </span>
    ),
  },
  {
    header: 'Esito',
    cell: (c) => (
      <span className="ui-cell-stack">
        <CandidateStatusPill candidate={c} />
        {c.status === 'accepted' && c.leadId && (
          <Link href={`/crm/lead/${encodeURIComponent(c.leadId)}`} className="ui-item-detail">
            Apri il lead
          </Link>
        )}
        {c.status === 'discarded' && c.discardedReason && <span className="ui-item-detail mail-text">{c.discardedReason}</span>}
      </span>
    ),
  },
  { header: 'Smistamento del CMO', cell: (c) => <MailTriageCell triage={c.triage} /> },
];

function CandidatesBody({ data, params }: { data: ListResponse<MailCandidateResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable caption="Candidati lead dalla posta" rows={data.items} columns={columns} rowKey={(c) => c.id} />
      <Pagination {...summary} />
    </>
  );
}
