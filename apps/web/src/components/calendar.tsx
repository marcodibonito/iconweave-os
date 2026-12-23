// Parti condivise della sezione Calendario: viste, stato dell'evento di una scadenza, pulsante «Sincronizza ora»,
// stato del collegamento, registro delle sincronizzazioni, cose che chiedono attenzione e vista del mese. Stati, esiti e
// permessi vengono dall'API: qui si mostrano, mai si deducono. Mai un valore delle credenziali né l'identificativo vero
// del calendario (l'API non li conosce). La pagina mostra solo le scadenze del sistema, mai appuntamenti personali.
import {
  type CalendarConnectionResponse,
  type CalendarDeadlineStatusResponse,
  type CalendarSyncRunResponse,
  type DeadlineResponse,
  LEDGER_STATUSES,
  type LedgerStatus,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { startCalendarSync } from '../app/calendario/actions';
import { DEADLINE_KIND, deadlineDayMarks, originHref } from '../lib/accounting-labels';
import type { CalendarDay } from '../lib/calendar';
import {
  CALENDAR_EVENT_STATE,
  CALENDAR_MANUAL_CHANGE,
  CALENDAR_SYNC_STATUS,
  CALENDAR_TRIGGER,
  calendarHeadline,
  calendarIssues,
  calendarRunOutcomeText,
  deadlineErrorText,
  eventStateLabel,
} from '../lib/calendar-labels';
import { WEEKDAY_SHORT } from '../lib/calendar-view';
import { dayHref } from '../lib/deadline-params';
import { formatDate, formatDateTime } from '../lib/format';
import { LEDGER_STATUS } from '../lib/governance-labels';
import { kindIcon } from './deadlines';
import { ActionForm, SubmitButton } from './form';
import { Button, type Column, DataList, DataTable, Pill } from './ui';
import { isSystemSlept, SYSTEM_SLEPT_STATUS } from '../lib/system-sleep-labels';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

// ——— Viste ———

export function CalendarTabs({ active }: { active: 'month' | 'runs' }) {
  return (
    <nav className="ui-tabs" aria-label="Viste del calendario">
      <Link href="/calendario" className="ui-tab" aria-current={active === 'month' ? 'page' : undefined}>
        Mese
      </Link>
      <Link href="/calendario/sincronizzazioni" className="ui-tab" aria-current={active === 'runs' ? 'page' : undefined}>
        Sincronizzazioni
      </Link>
    </nav>
  );
}

// ——— Etichette ———

export const calendarDeadlineHref = (deadlineId: string): string => `/calendario/scadenze/${encodeURIComponent(deadlineId)}`;
export const calendarRunHref = (runId: string): string => `/calendario/sincronizzazioni/${encodeURIComponent(runId)}`;

/** Stato dell'evento di una scadenza, come lo dice l'API. */
export function EventStatePill({ item }: { item: Pick<CalendarDeadlineStatusResponse, 'state' | 'eventExpected'> }) {
  const label = eventStateLabel(item);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Stato dell'evento che porta alla scheda della scadenza nel calendario; senza stato dall'API, lo dice. */
export function EventStateLink({ deadlineId, item }: { deadlineId: string; item: CalendarDeadlineStatusResponse | undefined }) {
  if (!item) return <span className="calv-unknown">Stato dell&apos;evento non disponibile</span>;
  const label = eventStateLabel(item);
  return (
    <Link href={calendarDeadlineHref(deadlineId)} className="calv-state-link" title={`Evento sul calendario: ${label.label}`}>
      <Pill tone={label.tone}>{label.label}</Pill>
    </Link>
  );
}

export function SyncRunStatusPill({ run }: { run: Pick<CalendarSyncRunResponse, 'status'> & { outcomeCode?: string | null } }) {
  const status = run.status === 'failed' && isSystemSlept(run.outcomeCode) ? SYSTEM_SLEPT_STATUS : CALENDAR_SYNC_STATUS[run.status];
  return <Pill tone={status.tone}>{status.label}</Pill>;
}

const isLedgerStatus = (value: string | null): value is LedgerStatus => value !== null && (LEDGER_STATUSES as readonly string[]).includes(value);

/** Stato dell'azione nel registro, con il collegamento alla sua scheda. */
export function LedgerLink({ ledgerId, ledgerStatus }: { ledgerId: string | null; ledgerStatus: string | null }) {
  if (ledgerId === null) return <>Nessuna azione nel registro</>;
  return (
    <span className="ui-cell-stack">
      <Link href={`/impostazioni/registro/${encodeURIComponent(ledgerId)}`} className="ui-row-link">
        Scheda dell&apos;azione nel registro
      </Link>
      {isLedgerStatus(ledgerStatus) ? (
        <span className="ui-item-detail">
          <Pill tone={LEDGER_STATUS[ledgerStatus].tone}>{LEDGER_STATUS[ledgerStatus].label}</Pill>
        </span>
      ) : (
        ledgerStatus && <code className="gov-code">{ledgerStatus}</code>
      )}
    </span>
  );
}

// ——— Sincronizza ora ———

/**
 * «Sincronizza ora»: accoda una sincronizzazione per il worker. Mentre una è in coda o in corso il pulsante è spento
 * (lo stato attivo lo dice l'API); l'API comunque non ne accoda una seconda.
 */
export function SyncButton({ activeRun }: { activeRun: CalendarSyncRunResponse | null }) {
  if (activeRun) {
    return (
      <Button variant="primary" disabled>
        Sincronizzazione {activeRun.status === 'running' ? 'in corso' : 'in coda'}…
      </Button>
    );
  }
  return (
    <ActionForm action={startCalendarSync} label="Sincronizza il calendario" className="inv-import-form">
      <SubmitButton pendingLabel="Accodamento…">Sincronizza ora</SubmitButton>
    </ActionForm>
  );
}

// ——— Stato del collegamento ———

/**
 * Stato del collegamento: arresto di emergenza, permessi dell'agente (con operazioni, livello e risorsa da concedere),
 * credenziali configurate o no, mai provato, pronto; poi l'ultima sincronizzazione.
 */
export function ConnectionStatus({ connection }: { connection: CalendarConnectionResponse }) {
  const headline = calendarHeadline(connection);
  const issues = calendarIssues(connection);
  const shown = connection.activeRun ?? connection.lastRun;
  return (
    <div className="inv-connection">
      <p className="inv-connection-head">
        <Pill tone={headline.tone}>{headline.label}</Pill>
        <span>Calendario dedicato, a nome dell&apos;agente {connection.agentKey}, tramite il Tool Gateway.</span>
      </p>
      {issues.length === 0 ? (
        <p className="card-note">Permessi concessi e credenziali provate dall&apos;ultima sincronizzazione arrivata al worker.</p>
      ) : (
        <ul className="inv-issues">
          {issues.map((issue) => (
            <li key={issue.kind}>
              <p>{issue.text}</p>
              {issue.kind === 'permission' && (
                <>
                  <p className="card-note">
                    Da concedere all&apos;agente {connection.agentKey} in{' '}
                    <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>, con la risorsa{' '}
                    <code className="gov-code">{issue.resource}</code> (o senza limiti di risorsa):
                  </p>
                  <ul className="inv-issue-details">
                    {(issue.missing ?? []).map((item) => (
                      <li key={item.operationType}>
                        {item.label} <code className="gov-code">{item.operationType}</code>
                        {item.level && <> · livello {item.level}</>} · {item.reason}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {issue.kind === 'emergency-stop' && (
                <p className="card-note">
                  Lo stato dell&apos;arresto è in <Link href="/impostazioni">Impostazioni</Link>.
                </p>
              )}
              {issue.kind === 'not-configured' && (
                <p className="card-note">
                  Le credenziali di Google Calendar vanno nel .env del worker con il comando di consenso, eseguito dal proprietario nel suo
                  terminale (vedi .env.example); poi il worker va riavviato. Interfaccia e API non le leggono.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown && (
        <DataList
          items={[
            { label: connection.activeRun ? 'Sincronizzazione attiva' : 'Ultima sincronizzazione', value: <SyncRunStatusPill run={shown} /> },
            {
              label: 'Richiesta',
              value: (
                <Link href={calendarRunHref(shown.id)} className="ui-row-link">
                  {formatDateTime(shown.requestedAt)}
                </Link>
              ),
            },
            { label: 'Esito', value: calendarRunOutcomeText(shown) },
          ]}
        />
      )}
    </div>
  );
}

// ——— Registro delle sincronizzazioni ———

export function CalendarRunsTable({ runs, caption }: { runs: readonly CalendarSyncRunResponse[]; caption: string }) {
  const columns: ReadonlyArray<Column<CalendarSyncRunResponse>> = [
    {
      header: 'Richiesta',
      primary: true,
      cell: (run) => (
        <span className="ui-cell-stack">
          <Link href={calendarRunHref(run.id)} className="ui-row-link">
            {formatDateTime(run.requestedAt)}
          </Link>
          <span className="ui-item-detail">{CALENDAR_TRIGGER[run.trigger]}</span>
        </span>
      ),
    },
    { header: 'Stato', cell: (run) => <SyncRunStatusPill run={run} /> },
    { header: 'Esito', cell: (run) => calendarRunOutcomeText(run) },
    {
      header: 'Avvisi',
      numeric: true,
      cell: (run) => (run.warnings.length === 0 ? '0' : <Link href={`${calendarRunHref(run.id)}#avvisi`}>{run.warnings.length}</Link>),
    },
  ];
  return <DataTable caption={caption} rows={runs} columns={columns} rowKey={(run) => run.id} />;
}

// ——— Cose che chiedono attenzione ———

/** Riga di una scadenza da guardare: titolo verso la sua scheda nel calendario, data, tipo, spiegazione. */
export function AttentionRow({ item }: { item: CalendarDeadlineStatusResponse }) {
  let detail: ReactNode = null;
  if (item.state === 'uncertain') {
    detail = (
      <>
        Il sistema non riprova la scrittura: alla prossima sincronizzazione legge l&apos;evento e chiude l&apos;esito.
        {item.ledgerId && (
          <>
            {' '}
            <Link href={`/impostazioni/registro/${encodeURIComponent(item.ledgerId)}`}>Scheda dell&apos;azione nel registro</Link>
            {isLedgerStatus(item.ledgerStatus) && <> ({LEDGER_STATUS[item.ledgerStatus].label.toLowerCase()})</>}.
          </>
        )}
      </>
    );
  } else if (item.state === 'restored' && item.manualChange) {
    detail = (
      <>
        {CALENDAR_MANUAL_CHANGE[item.manualChange.kind].text} Rilevato il {formatDateTime(item.manualChange.detectedAt)}.
      </>
    );
  } else if (item.state === 'restored') {
    detail = CALENDAR_EVENT_STATE.restored.text;
  } else if (item.state === 'error' && item.error) {
    detail = (
      <>
        <code className="gov-code">{item.error.code}</code> {deadlineErrorText(item.error.code)}
        {item.error.message && item.error.message !== deadlineErrorText(item.error.code) && <> {item.error.message}</>}
      </>
    );
  }
  return (
    <li className="ui-row calv-attention-row">
      <span className="ui-item-text">
        <span className="ui-item-title">
          <Link href={calendarDeadlineHref(item.deadlineId)} className="ui-row-link">
            {item.title}
          </Link>
        </span>
        <span className="dl-meta">
          <span>{formatDate(item.dueOn, 'long')}</span>
          <span className="dl-kind">
            {kindIcon(item.kind)} {DEADLINE_KIND[item.kind]}
          </span>
          {item.state === 'restored' && item.manualChange && <span>{CALENDAR_MANUAL_CHANGE[item.manualChange.kind].label}</span>}
        </span>
        {detail && <span className="ui-item-detail calv-attention-detail">{detail}</span>}
      </span>
      <EventStatePill item={item} />
    </li>
  );
}

// ——— Vista del mese ———

/** Scadenze mostrate in una casella del mese; le altre si contano e portano allo scadenzario del giorno. */
const SHOWN_PER_DAY = 3;

/**
 * Griglia del mese, da lunedì a domenica, con le scadenze aperte di ciascun giorno: tipo, titolo (verso il record
 * d'origine, o la scheda nel calendario per le manuali) e stato dell'evento. Il numero del giorno porta allo
 * scadenzario filtrato su quel giorno. Su uno schermo stretto restano i giorni con il punto: l'elenco è sotto.
 */
export function MonthGrid({
  label,
  weeks,
  today,
  byDay,
  states,
}: {
  label: string;
  weeks: CalendarDay[][];
  today: string;
  byDay: Map<string, DeadlineResponse[]>;
  states: Map<string, CalendarDeadlineStatusResponse>;
}) {
  const marks = new Map(deadlineDayMarks([...byDay.values()].flat()).map((mark) => [mark.iso, mark]));
  return (
    <table className="calv-grid" aria-label={label}>
      <thead>
        <tr>
          {WEEKDAY_SHORT.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]?.iso}>
            {week.map((day) => {
              const items = day.inMonth ? (byDay.get(day.iso) ?? []) : [];
              const mark = marks.get(day.iso);
              const isToday = day.iso === today;
              return (
                <td key={day.iso} className={cx('calv-cell', !day.inMonth && 'calv-out', isToday && 'calv-today', mark && `calv-mark-${mark.tone}`)}>
                  {items.length > 0 ? (
                    <Link
                      href={dayHref(day.iso)}
                      className="calv-day"
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={`${day.day}: ${mark?.label ?? ''}. Apri lo scadenzario di questo giorno`}
                      title={mark?.label}
                    >
                      {day.day}
                    </Link>
                  ) : (
                    <span className="calv-day" aria-current={isToday ? 'date' : undefined}>
                      {day.day}
                    </span>
                  )}
                  {items.length > 0 && (
                    <ul className="calv-items">
                      {items.slice(0, SHOWN_PER_DAY).map((deadline) => (
                        <MonthItem key={deadline.id} deadline={deadline} state={states.get(deadline.id)} />
                      ))}
                      {items.length > SHOWN_PER_DAY && (
                        <li className="calv-more">
                          <Link href={dayHref(day.iso)}>+ altre {items.length - SHOWN_PER_DAY}</Link>
                        </li>
                      )}
                    </ul>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MonthItem({ deadline, state }: { deadline: DeadlineResponse; state: CalendarDeadlineStatusResponse | undefined }) {
  const href = originHref(deadline.origin) ?? calendarDeadlineHref(deadline.id);
  const event = state ? eventStateLabel(state) : null;
  return (
    <li className={cx('calv-item', `calv-item-${deadline.state}`)}>
      <Link href={href} className="calv-item-title" title={`${DEADLINE_KIND[deadline.kind]}: ${deadline.title}`}>
        <span className="calv-item-kind" aria-hidden="true">
          {kindIcon(deadline.kind, 13)}
        </span>
        <span className="sr-only">{DEADLINE_KIND[deadline.kind]}: </span>
        {deadline.title}
      </Link>
      {event && state ? (
        <Link href={calendarDeadlineHref(deadline.id)} className={cx('calv-item-event', `calv-event-${event.tone}`)}>
          {event.label}
        </Link>
      ) : (
        <span className="calv-item-event calv-unknown">Stato non disponibile</span>
      )}
    </li>
  );
}
