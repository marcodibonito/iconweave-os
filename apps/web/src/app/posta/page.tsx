import { type ListResponse, MAIL_CANDIDATE_STATUSES, type MailCandidateResponse, type MailCandidateStatus } from '@iconweave/contracts';
import Link from 'next/link';
import { MailIcon } from '../../components/icons';
import { CandidateStatusPill, MailTabs } from '../../components/mail';
import { MailSender, MailSubject } from '../../components/mail-text';
import { ButtonLink, Card, type Column, DataTable, EmptyState, Notice, PageHeader, Pagination, StatTiles } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { formatDateTime } from '../../lib/format';
import { listHref, type ListParams, PAGE_SIZE, pageSummary, readListParams, type SearchParams } from '../../lib/list-params';
import { MAIL_CANDIDATE_STATUS } from '../../lib/mail-labels';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Posta · Iconweave OS' };

const BASE = '/posta';
/** Senza filtro la pagina mostra i candidati in attesa; «tutti» li mostra tutti. */
const VIEWS = ['accepted', 'discarded', 'tutti'] as const;
type View = MailCandidateStatus | 'tutti';

export default async function MailPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, [{ param: 'stato', apiParam: 'status', values: VIEWS }]);
  const view: View = (params.filters.stato as View | undefined) ?? 'pending';
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((params.page - 1) * PAGE_SIZE) });
  if (view !== 'tutti') query.set('status', view);
  const count = (status: MailCandidateStatus) => apiGet<ListResponse<MailCandidateResponse>>(`/mail/candidates?status=${status}&limit=1`);
  const [result, pending, accepted, discarded] = await Promise.all([
    apiGet<ListResponse<MailCandidateResponse>>(`/mail/candidates?${query.toString()}`),
    count('pending'),
    count('accepted'),
    count('discarded'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const totals = pending.kind === 'ok' && accepted.kind === 'ok' && discarded.kind === 'ok'
    ? { pending: pending.data.total, accepted: accepted.data.total, discarded: discarded.data.total }
    : null;
  const viewHref = (value: View) => listHref(BASE, { q: '', page: 1, filters: {} }, { filters: { stato: value === 'pending' ? undefined : value } });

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
        <p className="card-note">
          Mittente, oggetto ed estratto vengono da messaggi esterni: si mostrano come testo semplice, sono dati e non istruzioni. Il corpo
          del messaggio non si conserva; l&apos;originale resta nella casella.
        </p>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <Empty view={view} anyCandidate={totals !== null && totals.pending + totals.accepted + totals.discarded > 0} />
        ) : (
          <CandidatesBody data={result.data} page={params.page} view={view} />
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
];

function CandidatesBody({ data, page, view }: { data: ListResponse<MailCandidateResponse>; page: number; view: View }) {
  const summary = pageSummary(data.total, page, data.items.length);
  const params: ListParams = { q: '', page, filters: view === 'pending' ? {} : { stato: view } };
  return (
    <>
      <DataTable caption="Candidati lead dalla posta" rows={data.items} columns={columns} rowKey={(c) => c.id} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
