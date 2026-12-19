import type { CalendarConnectionResponse, CalendarDeadlineStatusResponse, CalendarEventState, DeadlineResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ConnectionBanner } from '../../components/connections';
import { DataAgeBanner } from '../../components/data-age';
import { LiveTopics } from '../../components/live-updates';
import {
  AttentionRow,
  CalendarTabs,
  ConnectionStatus,
  EventStateLink,
  MonthGrid,
  SyncButton,
} from '../../components/calendar';
import { DeadlineItem, DeadlineList } from '../../components/deadlines';
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '../../components/icons';
import { ButtonLink, Card, EmptyState, List, Notice, PageHeader } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiToday } from '../../lib/accounting-lookups';
import { apiGet } from '../../lib/api-data';
import { getConnections } from '../../lib/connection-data';
import { monthGrid, monthLabel, shiftMonth } from '../../lib/calendar';
import { calendarDeadlinesIn, calendarStates, monthDeadlines } from '../../lib/calendar-data';
import { ATTENTION_STATES, ATTENTION_TITLE, CALENDAR_EVENT_STATE } from '../../lib/calendar-labels';
import { dayHeading, groupByDay, monthHref, monthKey, monthOfDate, readMonth } from '../../lib/calendar-view';
import { dayHref } from '../../lib/deadline-params';
import { countLabel } from '../../lib/format';
import type { SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Calendario · Iconweave OS' };

const BASE = '/calendario';

export default async function CalendarPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const query = await searchParams;
  const today = await apiToday();
  const month = readMonth(query, today);
  const href = monthHref(month);
  const [deadlines, states, connection, connections, ...attention] = await Promise.all([
    monthDeadlines(month),
    calendarStates(),
    apiGet<CalendarConnectionResponse>('/calendar/connection'),
    getConnections(),
    ...ATTENTION_STATES.map((state) => calendarDeadlinesIn(state)),
  ]);
  if (deadlines.kind === 'unreachable' || deadlines.kind === 'not-found') return <ServiceUnavailable retryHref={href} />;

  const label = monthLabel(month.year, month.month);
  const prev = shiftMonth(month.year, month.month, -1);
  const next = shiftMonth(month.year, month.month, 1);
  const currentMonth = monthOfDate(today);
  const isCurrent = monthKey(month) === monthKey(currentMonth);
  const activeRun = connection.kind === 'ok' ? connection.data.activeRun : null;
  const stateMap = states.kind === 'ok' ? states.data.byId : new Map<string, CalendarDeadlineStatusResponse>();

  return (
    <WorkPage
      section="calendario"
      header={
        <PageHeader
          eyebrow="Giornata · scadenze sul calendario dedicato"
          title="Calendario"
          meta={<CalendarTabs active="month" />}
          actions={connection.kind === 'ok' ? <SyncButton activeRun={activeRun} /> : undefined}
        />
      }
    >
      <LiveTopics topics={['calendar']} />
      <ConnectionBanner connections={connections} only={['calendar']} />
      <DataAgeBanner connections={connections} area="calendar" renewalShown />
      <Notice tone="info">
        Fa fede lo scadenzario: il calendario Google dedicato ne è solo una copia, scritta dal sistema in un solo verso. Per cambiare
        una scadenza agisci qui, da <Link href="/scadenze">Scadenze</Link> o dal record d&apos;origine: uno spostamento, una modifica o una
        cancellazione fatti a mano in Google vengono ripristinati alla sincronizzazione successiva e segnalati. Qui compaiono solo le
        scadenze del sistema, mai gli appuntamenti personali.
      </Notice>
      {activeRun && (
        <Notice tone="info">
          Sincronizzazione {activeRun.status === 'running' ? 'in corso' : 'in coda'}: la pagina si aggiorna da sola quando cambia qualcosa.
        </Notice>
      )}

      <div className="grid">
        <AttentionCard results={attention} />

        <Card
          title="Collegamento"
          className="span-12"
          action={
            <ButtonLink href="/calendario/sincronizzazioni" size="sm">
              Sincronizzazioni
            </ButtonLink>
          }
        >
          {connection.kind === 'ok' ? (
            <ConnectionSummary connection={connection.data} />
          ) : (
            <Notice tone="error">Stato del collegamento non disponibile: riprova più tardi.</Notice>
          )}
        </Card>

        <Card title={label} className="span-12">
          <nav className="calv-nav" aria-label="Mesi">
            <ButtonLink href={monthHref(prev)} size="sm" variant="secondary">
              <ChevronLeftIcon size={16} /> {monthLabel(prev.year, prev.month)}
            </ButtonLink>
            {!isCurrent && (
              <ButtonLink href={BASE} size="sm" variant="ghost">
                Mese di oggi
              </ButtonLink>
            )}
            <ButtonLink href={monthHref(next)} size="sm" variant="secondary">
              {monthLabel(next.year, next.month)} <ChevronRightIcon size={16} />
            </ButtonLink>
          </nav>
          {deadlines.kind === 'error' ? (
            <Notice tone="error">{deadlines.message}</Notice>
          ) : (
            <>
              {states.kind !== 'ok' && <Notice tone="error">Stato degli eventi non disponibile: le scadenze si vedono, il loro stato no.</Notice>}
              {states.kind === 'ok' && states.data.truncated && (
                <Notice tone="info">Stato degli eventi letto solo in parte: per alcune scadenze non è mostrato.</Notice>
              )}
              {deadlines.data.truncated && (
                <Notice tone="info">
                  Il mese ha {countLabel(deadlines.data.total, 'scadenza aperta', 'scadenze aperte')}: qui ne compaiono {deadlines.data.items.length}.
                  Le altre sono nello <Link href="/scadenze">scadenzario</Link>.
                </Notice>
              )}
              <MonthGrid
                label={`Scadenze aperte di ${label}`}
                weeks={monthGrid(month.year, month.month)}
                today={today}
                byDay={groupByDay(deadlines.data.items)}
                states={stateMap}
              />
              <p className="cal-legend">
                <span><i className="cal-legend-overdue" /> Scaduta</span>
                <span><i className="cal-legend-due" /> In scadenza</span>
                <span><i /> Aperta</span>
                <span>Il numero del giorno apre lo scadenzario di quel giorno.</span>
              </p>
            </>
          )}
        </Card>

        <Card title={`Scadenze aperte di ${label}`} className="span-12">
          {deadlines.kind === 'error' ? (
            <Notice tone="error">{deadlines.message}</Notice>
          ) : deadlines.data.items.length === 0 ? (
            <EmptyState icon={<CalendarIcon size={26} />} title="Nessuna scadenza aperta in questo mese">
              Le scadenze nascono da contratti, abbonamenti, F24 e fatture importate, oppure si inseriscono a mano nello scadenzario.
            </EmptyState>
          ) : (
            <MonthList items={deadlines.data.items} today={today} states={stateMap} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function ConnectionSummary({ connection }: { connection: CalendarConnectionResponse }) {
  const { summary } = connection;
  const order: CalendarEventState[] = ['synced', 'to_write', 'uncertain', 'restored', 'error'];
  return (
    <>
      <ConnectionStatus connection={connection} />
      <dl className="inv-counts calv-summary">
        {order.map((state) => (
          <div key={state} className={summary[state] === 0 ? 'inv-count-zero' : undefined}>
            <dt>{CALENDAR_EVENT_STATE[state].filter}</dt>
            <dd>{summary[state]}</dd>
          </div>
        ))}
      </dl>
      <p className="card-note">
        Scadenze confrontate con il calendario: le aperte, più quelle chiuse o annullate che hanno avuto un evento. Conteggi dell&apos;API.
      </p>
    </>
  );
}

type AttentionResult = Awaited<ReturnType<typeof calendarDeadlinesIn>>;

/** Ciò che chiede attenzione: esiti incerti, modifiche fatte a mano e ripristinate, errori. Solo se c'è. */
function AttentionCard({ results }: { results: AttentionResult[] }) {
  const groups = ATTENTION_STATES.map((state, index) => ({ state, result: results[index] }));
  const failed = groups.some((group) => group.result?.kind !== 'ok');
  const filled = groups.flatMap((group) =>
    group.result?.kind === 'ok' && group.result.data.total > 0 ? [{ state: group.state, data: group.result.data }] : [],
  );
  if (!failed && filled.length === 0) {
    return (
      <Card title="Da guardare" className="span-12">
        <p className="card-note">Nessun esito incerto, nessuna modifica fatta a mano in Google, nessun errore.</p>
      </Card>
    );
  }
  return (
    <Card title="Da guardare" className="span-12 calv-attention">
      {failed && <Notice tone="error">Elenco non disponibile per intero: riprova più tardi.</Notice>}
      {filled.map(({ state, data }) => (
        <section key={state} className="calv-attention-group" aria-label={ATTENTION_TITLE[state]}>
          <h2 className="dl-group-title">
            {ATTENTION_TITLE[state]} · {data.total}
          </h2>
          <p className="card-note">{CALENDAR_EVENT_STATE[state].text}</p>
          <List label={ATTENTION_TITLE[state]}>
            {data.items.map((item) => (
              <AttentionRow key={item.deadlineId} item={item} />
            ))}
          </List>
          {data.total > data.items.length && <p className="card-note">Mostrate le prime {data.items.length}.</p>}
        </section>
      ))}
    </Card>
  );
}

/** Elenco del mese per giorno: lo stesso contenuto della griglia, leggibile anche su uno schermo stretto. */
function MonthList({
  items,
  today,
  states,
}: {
  items: readonly DeadlineResponse[];
  today: string;
  states: Map<string, CalendarDeadlineStatusResponse>;
}) {
  return (
    <div className="calv-list">
      {[...groupByDay(items).entries()].map(([iso, day]) => (
        <section key={iso} aria-label={dayHeading(iso)}>
          <h2 className="calv-list-day">
            <span>{dayHeading(iso)}</span>
            <Link href={dayHref(iso)} className="calv-list-link">
              Apri nello scadenzario
            </Link>
          </h2>
          <DeadlineList label={`Scadenze di ${dayHeading(iso)}`}>
            {day.map((deadline) => (
              <DeadlineItem
                key={deadline.id}
                deadline={deadline}
                today={today}
                actions={<EventStateLink deadlineId={deadline.id} item={states.get(deadline.id)} />}
              />
            ))}
          </DeadlineList>
        </section>
      ))}
    </div>
  );
}
