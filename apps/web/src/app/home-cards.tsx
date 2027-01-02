// Blocchi della Home, uno per blocco dell'immagine di riferimento, tutti con dati veri dell'API:
// riquadri in alto (Nuovo, Scadenze, Fatture, CRM), Da guardare, CRM, calendario della settimana, scadenze, approvazioni,
// anelli delle fatture, prossima scadenza. Senza dati, uno stato vuoto onesto; API non raggiungibile, il messaggio dentro
// il blocco (il resto della Home resta visibile). Nessun numero, nome o testo inventato.
import {
  type AgentReportListItem,
  type AgentTaskSummaryResponse,
  type CommercialChainListItem,
  type BackupSummaryResponse,
  type DelegationsResponse,
  type RetentionSummaryResponse,
  type InterruptedWorkSummaryResponse,
  type AgentReportResponse,
  type AgentReportSchedulesResponse,
  type ApprovalResponse,
  type ApprovalSummaryResponse,
  type CalendarConnectionResponse,
  type CommissionResponse,
  type CommissionReviewResponse,
  type DeadlineResponse,
  type FinanceDashboardResponse,
  type InvoiceResponse,
  type LeadResponse,
  type LedgerSummaryResponse,
  type ListResponse,
  type MailCandidateResponse,
  type ModelAssignmentsResponse,
  type ModelConnectionResponse,
  type ModelSummaryResponse,
  type NotificationSummaryResponse,
  type OpportunityResponse,
  type OutboundEmailResponse,
  type SystemReportLevel,
  type TaxPaymentResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { DeadlineStatePill, kindIcon } from '../components/deadlines';
import { Illustration } from '../components/illustration';
import { BellIcon, ChartIcon, ClockIcon, CommissionIcon, DeadlineIcon, FunnelIcon, MailIcon, PlusIcon, ReportIcon, ShieldIcon, SparkIcon, StampIcon, TaskIcon, TaxIcon, CalendarIcon } from '../components/icons';
import { NoReportToday } from '../components/report-schedules';
import { WeekStrip } from '../components/week-strip';
import { buttonClass, EmptyState, Pill, Ring } from '../components/ui';
import { DEADLINE_KIND, deadlineDayMarks, dueText, originHref } from '../lib/accounting-labels';
import { deadlineSummary } from '../lib/accounting-lookups';
import { BRIEFING_TASK, EVENING_TASK, isTodayBriefing, MODEL_TEXT_NOTE, REPORT_LEVEL, reportHref, REPORTS_HREF, reportWatch, SYSTEM_REPORT_TASK } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { isoDate, zonedParts } from '../lib/calendar';
import { attentionTotal } from '../lib/calendar-labels';
import { LEAD_SOURCE, LEAD_STATUS, leadTitle, OPPORTUNITY_STAGE } from '../lib/crm-labels';
import { dayHref } from '../lib/deadline-params';
import { countLabel, formatAmount, formatDate, formatDateTime, formatOptionalAmount } from '../lib/format';
import { operationLabel } from '../lib/governance-labels';
import { clientNames } from '../lib/lookups';
import { agentBudgetWatch } from '../lib/agent-budget-labels';
import { AGENT_BUDGET_HREF, BUDGET_HREF, budgetWatch } from '../lib/model-budget-labels';
import { BACKUP_HREF, backupWatch } from '../lib/backup-labels';
import { getBankCoverage } from '../lib/bank-coverage-data';
import { bankCoverageWatch } from '../lib/bank-coverage-labels';
import { getConnections } from '../lib/connection-data';
import { getWorkerStatus } from '../lib/worker-status-data';
import { WORKER_STATUS_HREF, workerWatch } from '../lib/worker-status-labels';
import { CONNECTIONS_HREF, connectionWatch } from '../lib/connection-labels';
import { dataAgeWatch } from '../lib/data-age-labels';
import { CHAIN_WATCH_LIMIT, chainWatch } from '../lib/commercial-chain-labels';
import { delegationsWatch } from '../lib/delegation-labels';
import { RETENTION_HREF, retentionWatch } from '../lib/retention-labels';
import { INTERRUPTED_WORK_HREF, interruptedWatch } from '../lib/interrupted-work-labels';
import { chatgptReauthorizationWatch, modelWatch } from '../lib/model-labels';
import { notificationWatch } from '../lib/notification-labels';
import { UNREACHABLE_MESSAGE } from '../lib/unreachable';
import { isTodayEveningReport } from '../lib/evening-report-labels';
import { skippedTurnToday } from '../lib/report-schedule-labels';
import { PROPOSED_GROUP_ANCHOR, proposedCountText } from '../lib/task-planning-labels';
import { CLOSURE_FILTER_HREF, homeClosuresText } from '../lib/agent-task-closure-labels';
import { homeOverdueText, homeQuestionsText, OVERDUE_FILTER_HREF, QUESTIONS_FILTER_HREF } from '../lib/agent-task-questions-labels';
import { homeMessagesText, WAITING_FILTER_HREF } from '../lib/agent-task-conversation-labels';
import { DeadlineActions } from './scadenze/deadline-actions';
import { LOOKUP_LIMIT } from '../lib/list-params';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

function Unreachable() {
  return (
    <p className="ui-error" role="alert">
      {UNREACHABLE_MESSAGE}
    </p>
  );
}

/** Scheda bianca della Home con titolo e comando in alto a destra. */
function HomeCard({
  title,
  action,
  className,
  id,
  children,
}: {
  title: string;
  action?: ReactNode;
  className: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className={cx('ui-card', 'home-card', className)} id={id} aria-labelledby={id ? `${id}-titolo` : undefined}>
      <header className="ui-card-head">
        <h2 className="ui-card-title" id={id ? `${id}-titolo` : undefined}>
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function HeadLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="home-head-link">
      {children}
    </Link>
  );
}


// ——— Riquadri in alto a destra ———

const NEW_LINKS: ReadonlyArray<{ href: string; label: string; detail: string }> = [
  { href: '/crm/lead/nuovo', label: 'Lead', detail: 'Un contatto commerciale arrivato' },
  { href: '/clienti/nuovo', label: 'Cliente', detail: 'Anagrafica con referenti' },
  { href: '/crm/trattative/nuova', label: 'Trattativa', detail: 'Con offerte a versioni' },
  { href: '/contratti/nuovo', label: 'Contratto', detail: 'Registrato a mano' },
  { href: '/abbonamenti/nuovo', label: 'Abbonamento', detail: 'Venduto o acquistato' },
  { href: '/f24/nuovo', label: 'F24', detail: 'Inserito a mano' },
  { href: '/fornitori/nuovo', label: 'Fornitore', detail: 'Anche un agente di vendita' },
  { href: '/scadenze', label: 'Scadenza a mano', detail: 'Dallo scadenzario' },
];

/** «Nuovo»: il riquadro tratteggiato con il «+» apre l'elenco delle pagine di inserimento che esistono già. */
function NewTile() {
  return (
    <details className="home-new">
      <summary className="home-new-face">
        <span className="home-new-plus" aria-hidden="true">
          <PlusIcon size={15} />
        </span>
        <span className="home-new-label">Nuovo</span>
      </summary>
      <ul className="home-new-menu" aria-label="Inserisci">
        {NEW_LINKS.map((item) => (
          <li key={item.href + item.label}>
            <Link href={item.href}>
              <span>
                {item.label}
                <small>{item.detail}</small>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

function FeatureTile({ href, art, title, text }: { href: string; art: 'scadenze' | 'fatture' | 'crm'; title: string; text: string }) {
  return (
    <Link href={href} className="home-tile">
      <Illustration name={art} className="home-tile-art" />
      <span className="home-tile-title">{title}</span>
      <span className="home-tile-text">{text}</span>
    </Link>
  );
}

const countOf = (result: { kind: string; data?: { total: number } }): number | null =>
  result.kind === 'ok' && result.data ? result.data.total : null;

/** I tre riquadri delle funzioni principali, ognuno con un dato vero; se la lettura non riesce, lo dice. */
export async function HomeTiles() {
  const invoiceCount = (query: string) => apiGet<ListResponse<InvoiceResponse>>(`/invoices?${query}&limit=1`);
  const [summary, issuedUnpaid, issuedPartial, fresh, qualifying, open, proposal] = await Promise.all([
    deadlineSummary(),
    invoiceCount('direction=issued&documentType=invoice&paymentStatus=unpaid'),
    invoiceCount('direction=issued&documentType=invoice&paymentStatus=partial'),
    apiGet<ListResponse<LeadResponse>>('/leads?status=new&limit=1'),
    apiGet<ListResponse<LeadResponse>>('/leads?status=qualifying&limit=1'),
    apiGet<ListResponse<OpportunityResponse>>('/opportunities?stage=open&limit=1'),
    apiGet<ListResponse<OpportunityResponse>>('/opportunities?stage=proposal&limit=1'),
  ]);
  const unavailable = 'Dato non disponibile';
  let deadlines = unavailable;
  if (summary.kind === 'ok') {
    const { overdue, due_soon: dueSoon, open: later } = summary.data.counts;
    const total = overdue + dueSoon + later;
    deadlines = total === 0 ? 'Nessuna scadenza aperta' : `${countLabel(total, 'aperta', 'aperte')}${overdue > 0 ? `, ${countLabel(overdue, 'scaduta', 'scadute')}` : ''}`;
  }
  const unpaid = countOf(issuedUnpaid);
  const partial = countOf(issuedPartial);
  const invoices = unpaid === null || partial === null ? unavailable : unpaid + partial === 0 ? 'Nessuna emessa da incassare' : `${countLabel(unpaid + partial, 'emessa', 'emesse')} da incassare`;
  const leads = [countOf(fresh), countOf(qualifying)];
  const deals = [countOf(open), countOf(proposal)];
  const crm =
    leads.includes(null) || deals.includes(null)
      ? unavailable
      : `${countLabel((leads[0] ?? 0) + (leads[1] ?? 0), 'lead', 'lead')} da qualificare, ${countLabel((deals[0] ?? 0) + (deals[1] ?? 0), 'trattativa', 'trattative')}`;
  return (
    <div className="home-tiles">
      <NewTile />
      <FeatureTile href="/scadenze" art="scadenze" title="Scadenze" text={deadlines} />
      <FeatureTile href="/fatture" art="fatture" title="Fatture" text={invoices} />
      <FeatureTile href="/crm" art="crm" title="CRM" text={crm} />
    </div>
  );
}

// ——— Da guardare ———

interface WatchItem {
  key: string;
  title: string;
  href: string;
  detail: string;
  tone: 'success' | 'warning' | 'danger';
  meta: ReactNode[];
}

/**
 * Le cose che aspettano il proprietario (al posto delle notifiche del riferimento): richieste di consenso, azioni con
 * esito incerto, compiti proposti dal CEO, candidati dalla posta, bozze di F24, eventi del calendario, provvigioni da esaminare. Compare solo ciò
 * che c'è; il primo è in rilievo.
 */
export async function WatchCard({ className }: { className: string }) {
  const [approvals, latestApproval, ledger, mail, drafts, calendar, reviews, anomalies, finance, uncertainEmails, approvedEmails, notifications, models, modelConnection, modelAssignments, latestReport, tasks, backups, interrupted, retention, delegations, readyChains, stoppedChains, connections, bankCoverage, worker] = await Promise.all([
    apiGet<ApprovalSummaryResponse>('/approvals/summary'),
    apiGet<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&presentationState=presented&limit=1'),
    apiGet<LedgerSummaryResponse>('/ledger/summary'),
    apiGet<ListResponse<MailCandidateResponse>>('/mail/candidates?status=pending&limit=1'),
    apiGet<ListResponse<TaxPaymentResponse>>('/tax-payments?status=draft&limit=1'),
    apiGet<CalendarConnectionResponse>('/calendar/connection'),
    apiGet<ListResponse<CommissionReviewResponse>>('/commission-reviews?status=open&limit=1'),
    apiGet<ListResponse<CommissionResponse>>('/commissions/anomalies?limit=1'),
    apiGet<FinanceDashboardResponse>('/finance/dashboard'),
    // Email in uscita da guardare: esito incerto, e approvate ma non partite (consenso ancora da usare). Quelle in attesa
    // del consenso sono già tra le richieste di consenso: non si contano due volte.
    apiGet<ListResponse<OutboundEmailResponse>>('/outbound-emails?state=uncertain&limit=1'),
    apiGet<ListResponse<OutboundEmailResponse>>(`/outbound-emails?state=approved&limit=${LOOKUP_LIMIT}`),
    // Notifiche Telegram: solo se qualcosa non va (gli invii incerti li conta già la riga delle azioni da chiarire).
    apiGet<NotificationSummaryResponse>('/notifications/summary'),
    // Modelli degli agenti: solo se una forzatura scaduta blocca le chiamate, o una attiva sta per scadere.
    apiGet<ModelSummaryResponse>('/models/summary'),
    // ChatGPT con l'abbonamento: solo se è da riautorizzare e una sua voce attiva è assegnata a un agente (le
    // assegnazioni sono una riga per agente, quindi l'elenco è completo).
    apiGet<ModelConnectionResponse>('/models/connection'),
    apiGet<ModelAssignmentsResponse>('/models/assignments'),
    // Rapporto tecnico del CTO: solo se l'ultimo completato dice «da guardare» o «critico» e ha al più 7 giorni (il
    // briefing del CEO ha la sua scheda).
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${SYSTEM_REPORT_TASK}&status=completed&limit=1`),
    // Compiti proposti dal CEO che aspettano la tua decisione (accetta o rifiuta).
    apiGet<AgentTaskSummaryResponse>('/tasks/summary'),
    // Backup: solo se c'è qualcosa da guardare (non configurati, nessuna copia, copia vecchia, prova non recente, errore).
    apiGet<BackupSummaryResponse>('/backups/summary'),
    // Lavoro interrotto (worker fermato o perso, presa in carico scaduta, azioni incerte): solo se c'è da riprendere.
    apiGet<InterruptedWorkSummaryResponse>('/interrupted-work/summary'),
    // Conservazione dei dati: solo se l'ultima pulizia degli eventi non è riuscita.
    apiGet<RetentionSummaryResponse>('/retention'),
    // Deleghe al CEO: solo compiti aperti con una delega e fermi, o una delega ferma per la regola di arresto.
    apiGet<DelegationsResponse>('/delegations'),
    // Catene commerciali: pronte per il consenso o ferme negli ultimi 7 giorni (le più recenti per prime).
    apiGet<ListResponse<CommercialChainListItem>>(`/commercial-chains?status=ready_for_consent&limit=${CHAIN_WATCH_LIMIT}`),
    apiGet<ListResponse<CommercialChainListItem>>(`/commercial-chains?status=stopped&limit=${CHAIN_WATCH_LIMIT}`),
    // Collegamenti con le credenziali rifiutate: solo se c'è qualcosa da rinnovare.
    getConnections(),
    // Estratti conto vecchi o mai caricati: solo per i conti attivi.
    getBankCoverage(),
    // Worker fermo, silenzioso o mai avviato (puntata 113): in cima, perché finché non riparte nulla si muove.
    getWorkerStatus(),
  ]);
  const items: WatchItem[] = [];
  const workerIssue = worker === null ? null : workerWatch(worker);
  if (workerIssue) {
    items.push({
      key: 'worker',
      title: workerIssue.title,
      href: WORKER_STATUS_HREF,
      detail: workerIssue.detail,
      tone: 'danger',
      meta: [<span key="since"><ClockIcon size={13} /> {workerIssue.meta}</span>],
    });
  }
  if (approvals.kind === 'ok' && approvals.data.pending > 0) {
    const first = latestApproval.kind === 'ok' ? latestApproval.data.items[0] : undefined;
    items.push({
      key: 'approvazioni',
      title: 'Richieste di consenso',
      href: '/approvazioni',
      detail: `${countLabel(approvals.data.pending, 'richiesta attende', 'richieste attendono')} la tua decisione`,
      tone: 'warning',
      meta: first
        ? [
            <span key="op"><StampIcon size={13} /> {operationLabel(first.operationType)}</span>,
            <span key="at"><ClockIcon size={13} /> {formatDateTime(first.requestedAt)}</span>,
          ]
        : [],
    });
  }
  if (ledger.kind === 'ok' && ledger.data.uncertain > 0) {
    items.push({
      key: 'registro',
      title: 'Azioni da chiarire',
      href: '/impostazioni/registro',
      detail: `${countLabel(ledger.data.uncertain, 'azione', 'azioni')} con esito incerto`,
      tone: ledger.data.overdue > 0 ? 'danger' : 'warning',
      meta: [
        <span key="old"><ClockIcon size={13} /> {ledger.data.overdue > 0 ? `${countLabel(ledger.data.overdue, 'da oltre 24 ore', 'da oltre 24 ore')}` : 'Entro le 24 ore'}</span>,
        <span key="manual"><ShieldIcon size={13} /> {countLabel(ledger.data.manualCloseAllowed, 'chiudibile a mano', 'chiudibili a mano')}</span>,
      ],
    });
  }
  const connectionIssue = connections === null ? null : connectionWatch(connections);
  if (connectionIssue) {
    items.push({
      key: 'collegamenti',
      title: connectionIssue.title,
      href: CONNECTIONS_HREF,
      detail: connectionIssue.detail,
      tone: 'danger',
      meta: [<span key="since"><ClockIcon size={13} /> {connectionIssue.meta}</span>],
    });
  }
  const aged = connections === null ? null : dataAgeWatch(connections);
  if (aged) {
    items.push({
      key: 'letture-ferme',
      title: aged.title,
      href: aged.href,
      detail: aged.detail,
      tone: 'warning',
      meta: [<span key="old"><ClockIcon size={13} /> I dati successivi mancano</span>],
    });
  }
  const statements = bankCoverageWatch(bankCoverage);
  if (statements) {
    items.push({
      key: 'estratti-conto',
      title: statements.title,
      href: statements.href,
      detail: statements.detail,
      tone: 'warning',
      meta: [<span key="old"><ClockIcon size={13} /> I pagamenti successivi non si vedono</span>],
    });
  }
  const emailUncertain = uncertainEmails.kind === 'ok' ? uncertainEmails.data.total : 0;
  // Lo stato preciso (approvata, non partita) è quello dell'API, riga per riga.
  const emailBlocked = approvedEmails.kind === 'ok' ? approvedEmails.data.items.filter((email) => email.state.code === 'approved_not_sent').length : 0;
  if (emailUncertain + emailBlocked > 0) {
    const parts = [
      emailUncertain > 0 ? countLabel(emailUncertain, 'con esito incerto', 'con esito incerto') : null,
      emailBlocked > 0 ? countLabel(emailBlocked, 'approvata ma non partita', 'approvate ma non partite') : null,
    ].filter((part): part is string => part !== null);
    items.push({
      key: 'email',
      title: 'Email in uscita',
      href: emailUncertain > 0 && emailBlocked === 0 ? '/posta/inviate?stato=uncertain' : emailBlocked > 0 && emailUncertain === 0 ? '/posta/inviate?stato=approved' : '/posta/inviate',
      detail: `Email: ${parts.join(', ')}`,
      tone: emailUncertain > 0 ? 'danger' : 'warning',
      meta: [<span key="mail"><MailIcon size={13} /> {emailUncertain > 0 ? 'Da chiarire, non si rimandano' : 'Il motivo è nella scheda'}</span>],
    });
  }
  if (tasks.kind === 'ok' && tasks.data.proposed > 0) {
    items.push({
      key: 'compiti-proposti',
      title: 'Compiti proposti dal CEO',
      href: `/compiti#${PROPOSED_GROUP_ANCHOR}`,
      detail: proposedCountText(tasks.data.proposed),
      tone: 'warning',
      meta: [<span key="who"><TaskIcon size={13} /> Accetta o rifiuta: finché non decidi, nessuno ci lavora</span>],
    });
  }
  // Chiusure proposte dagli agenti che aspettano il proprietario (puntata 91).
  const closuresText = tasks.kind === 'ok' ? homeClosuresText(tasks.data.closuresPending) : null;
  if (closuresText) {
    items.push({
      key: 'chiusure-proposte',
      title: 'Compiti da chiudere',
      href: CLOSURE_FILTER_HREF,
      detail: closuresText,
      tone: 'warning',
      meta: [<span key="who"><TaskIcon size={13} /> Chiudi il compito o rispondi che cosa manca: l’agente non chiude nulla</span>],
    });
  }
  // Compiti che aspettano il proprietario (puntata 98): domande senza risposta e scadenze passate.
  const questionsText = tasks.kind === 'ok' ? homeQuestionsText(tasks.data.questionsOpen) : null;
  if (questionsText) {
    items.push({
      key: 'domande-compiti',
      title: 'Domande degli agenti',
      href: QUESTIONS_FILTER_HREF,
      detail: questionsText,
      tone: 'warning',
      meta: [<span key="who"><TaskIcon size={13} /> Finché non rispondi o non cambi il compito, il battito aspetta</span>],
    });
  }
  const overdueText = tasks.kind === 'ok' ? homeOverdueText(tasks.data.overdue) : null;
  if (overdueText) {
    items.push({
      key: 'compiti-scaduti',
      title: 'Compiti scaduti',
      href: OVERDUE_FILTER_HREF,
      detail: overdueText,
      tone: 'warning',
      meta: [<span key="when"><ClockIcon size={13} /> Sposta la data, chiudi o annulla: nulla si ferma da solo</span>],
    });
  }
  // Conversazione nei compiti (puntata 87): messaggi in attesa da oltre 24 ore o chiusi senza risposta negli ultimi 7
  // giorni (soglie proposte). I messaggi in attesa da meno restano solo nell'elenco dei compiti.
  const messagesText = tasks.kind === 'ok' ? homeMessagesText(tasks.data) : null;
  if (messagesText) {
    items.push({
      key: 'messaggi-compiti',
      title: 'Messaggi ai compiti',
      href: WAITING_FILTER_HREF,
      detail: messagesText,
      tone: 'warning',
      meta: [<span key="who"><TaskIcon size={13} /> L’agente risponde nel prossimo aggiornamento; rispondere non cambia il compito</span>],
    });
  }
  const chains = chainWatch(
    readyChains.kind === 'ok' ? readyChains.data.items : [],
    stoppedChains.kind === 'ok' ? stoppedChains.data.items : [],
    new Date(),
  );
  if (chains) {
    items.push({
      key: 'catene',
      title: 'Catene commerciali',
      href: chains.href,
      detail: chains.detail,
      tone: chains.tone,
      meta: [<span key="why"><FunnelIcon size={13} /> {chains.hint}</span>],
    });
  }
  const delegated = delegations.kind === 'ok' ? delegationsWatch(delegations.data) : null;
  if (delegated) {
    items.push({
      key: 'deleghe',
      title: 'Deleghe al CEO',
      href: delegated.href,
      detail: delegated.detail,
      tone: delegated.tone,
      meta: [<span key="why"><TaskIcon size={13} /> {delegated.hint}</span>],
    });
  }
  if (mail.kind === 'ok' && mail.data.total > 0) {
    const first = mail.data.items[0];
    items.push({
      key: 'posta',
      title: 'Candidati dalla posta',
      href: '/posta',
      detail: `${countLabel(mail.data.total, 'candidato da accettare o scartare', 'candidati da accettare o scartare')}`,
      tone: 'success',
      meta: first ? [<span key="at"><MailIcon size={13} /> Ultimo arrivato {formatDateTime(first.receivedAt)}</span>] : [],
    });
  }
  if (drafts.kind === 'ok' && drafts.data.total > 0) {
    items.push({
      key: 'f24',
      title: 'Bozze di F24',
      href: '/f24?stato=draft',
      detail: `${countLabel(drafts.data.total, 'bozza arrivata per email da confermare', 'bozze arrivate per email da confermare')}`,
      tone: 'success',
      meta: [<span key="src"><TaxIcon size={13} /> Dal commercialista</span>],
    });
  }
  const calendarAttention = calendar.kind === 'ok' ? attentionTotal(calendar.data.summary) : 0;
  if (calendarAttention > 0) {
    items.push({
      key: 'calendario',
      title: 'Eventi del calendario',
      href: '/calendario',
      detail: `${countLabel(calendarAttention, 'evento da guardare', 'eventi da guardare')}: esiti incerti, modifiche fatte a mano o errori`,
      tone: 'danger',
      meta: [<span key="cal"><CalendarIcon size={13} /> Calendario dedicato</span>],
    });
  }
  const commissionAttention = (reviews.kind === 'ok' ? reviews.data.total : 0) + (anomalies.kind === 'ok' ? anomalies.data.total : 0);
  if (commissionAttention > 0) {
    items.push({
      key: 'provvigioni',
      title: 'Provvigioni da esaminare',
      href: '/provvigioni/da-esaminare',
      detail: `${countLabel(commissionAttention, 'esame o anomalia', 'esami o anomalie')} da chiudere`,
      tone: 'warning',
      meta: [<span key="cm"><CommissionIcon size={13} /> Agenti di vendita</span>],
    });
  }
  // Segnali del cruscotto dell'amministrazione (anno in corso): quanti ne ha dati l'API, gli allarmi a parte.
  if (finance.kind === 'ok' && finance.data.signals.length > 0) {
    const signals = finance.data.signals;
    const warnings = signals.filter((signal) => signal.severity === 'warning').length;
    items.push({
      key: 'amministrazione',
      title: "Segnali dell'amministrazione",
      href: '/amministrazione',
      detail: `${countLabel(signals.length, 'segnale attivo', 'segnali attivi')} nel cruscotto${warnings > 0 ? `, ${countLabel(warnings, 'allarme', 'allarmi')}` : ''}`,
      tone: warnings > 0 ? 'danger' : 'warning',
      meta: [<span key="fin"><ChartIcon size={13} /> Dati al {formatDate(finance.data.today)}</span>],
    });
  }
  const notificationIssue = notifications.kind === 'ok' ? notificationWatch(notifications.data) : null;
  if (notificationIssue) {
    items.push({
      key: 'notifiche',
      title: 'Notifiche Telegram',
      href: '/impostazioni/notifiche',
      detail: notificationIssue.detail,
      tone: notificationIssue.tone,
      meta: [<span key="ntf"><BellIcon size={13} /> {notificationIssue.meta}</span>],
    });
  }
  const modelIssue = models.kind === 'ok' ? modelWatch(models.data) : null;
  if (modelIssue) {
    items.push({
      key: 'modelli',
      title: modelIssue.title,
      href: models.kind === 'ok' && models.data.blockedByExpiry > 0 ? '/impostazioni/modelli/forzature?stato=expired' : '/impostazioni/modelli/forzature?stato=active',
      detail: modelIssue.detail,
      tone: modelIssue.tone,
      meta: [<span key="mdl"><SparkIcon size={13} /> {modelIssue.meta}</span>],
    });
  }
  // Tetto di spesa dei modelli: mancante con un agente che ha un modello, o mese o giorno dall'80% (dall'API, mai ricalcolato).
  const budgetIssue = models.kind === 'ok' ? budgetWatch(models.data.budget) : null;
  if (budgetIssue) {
    items.push({
      key: 'modelli-spesa',
      title: budgetIssue.title,
      href: BUDGET_HREF,
      detail: budgetIssue.detail,
      tone: budgetIssue.tone,
      meta: [<span key="spesa"><SparkIcon size={13} /> {budgetIssue.meta}</span>],
    });
  }
  // Tetto mensile degli agenti (puntata 86): un agente dall'80% del suo tetto o fermo (dall'API, mai ricalcolato).
  const agentBudgetIssue = models.kind === 'ok' ? agentBudgetWatch({ agents: models.data.budget.agentBudgets ?? [] }) : null;
  if (agentBudgetIssue) {
    items.push({
      key: 'modelli-spesa-agenti',
      title: agentBudgetIssue.title,
      href: AGENT_BUDGET_HREF,
      detail: agentBudgetIssue.detail,
      tone: agentBudgetIssue.tone,
      meta: [<span key="spesa-agenti"><SparkIcon size={13} /> {agentBudgetIssue.meta}</span>],
    });
  }
  const chatgptIssue =
    modelConnection.kind === 'ok' && modelAssignments.kind === 'ok' ? chatgptReauthorizationWatch(modelConnection.data, modelAssignments.data) : null;
  if (chatgptIssue) {
    items.push({
      key: 'modelli-chatgpt',
      title: chatgptIssue.title,
      href: '/impostazioni/modelli',
      detail: chatgptIssue.detail,
      tone: chatgptIssue.tone,
      meta: [<span key="cgpt"><SparkIcon size={13} /> {chatgptIssue.meta}</span>],
    });
  }
  const reportIssue = latestReport.kind === 'ok' ? reportWatch(latestReport.data.items[0], new Date()) : null;
  if (reportIssue) {
    items.push({
      key: 'rapporto-cto',
      title: reportIssue.title,
      href: reportIssue.href,
      detail: reportIssue.detail,
      tone: reportIssue.tone,
      meta: [<span key="rpt"><ReportIcon size={13} /> {reportIssue.meta}</span>],
    });
  }
  const backupIssue = backups.kind === 'ok' ? backupWatch(backups.data) : null;
  if (backupIssue) {
    items.push({
      key: 'backup',
      title: backupIssue.title,
      href: BACKUP_HREF,
      detail: backupIssue.detail,
      tone: backupIssue.tone,
      meta: [<span key="bkp"><ShieldIcon size={13} /> {backupIssue.meta}</span>],
    });
  }
  const interruptedIssue = interrupted.kind === 'ok' ? interruptedWatch(interrupted.data) : null;
  if (interruptedIssue) {
    items.push({
      key: 'ripresa',
      title: interruptedIssue.title,
      href: INTERRUPTED_WORK_HREF,
      detail: interruptedIssue.detail,
      tone: interruptedIssue.tone,
      meta: [<span key="rip"><ShieldIcon size={13} /> {interruptedIssue.meta}</span>],
    });
  }
  const retentionIssue = retention.kind === 'ok' ? retentionWatch(retention.data) : null;
  if (retentionIssue) {
    items.push({
      key: 'conservazione',
      title: retentionIssue.title,
      href: RETENTION_HREF,
      detail: retentionIssue.detail,
      tone: retentionIssue.tone,
      meta: [<span key="cons"><ClockIcon size={13} /> {retentionIssue.meta}</span>],
    });
  }
  const failed = [approvals, ledger, mail, drafts].every((result) => result.kind !== 'ok');
  return (
    <HomeCard title="Da guardare" className={className} id="da-guardare">
      {failed ? (
        <Unreachable />
      ) : items.length === 0 ? (
        <EmptyState icon={<ShieldIcon size={24} />} title="Niente da guardare">
          Nessuna richiesta di consenso, nessuna azione incerta, nessun candidato o bozza in attesa.
        </EmptyState>
      ) : (
        <ul className="watch-list">
          {items.map((item) => (
            <li key={item.key} className="watch-item">
              <span className="watch-title">
                <Link href={item.href}>{item.title}</Link>
                <span className={cx('watch-dot', item.tone !== 'success' && `watch-dot-${item.tone}`)} aria-hidden="true" />
              </span>
              <span className="watch-detail">{item.detail}</span>
              {item.meta.length > 0 && <span className="watch-meta">{item.meta}</span>}
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}

// ——— Briefing e rapporto della sera di oggi ———

/**
 * Sintesi dell'ultimo briefing del mattino e dell'ultimo rapporto della sera del CEO completati oggi (fuso di Roma), come
 * testo semplice e con la nota che li ha scritti un modello; senza un rapporto di oggi, il rimando per chiederlo o, se il
 * turno pianificato di oggi è saltato, il motivo e il rimando alla pianificazione. Se l'API
 * non risponde per uno dei due, l'altro resta. Il testo non va mai nelle notifiche.
 */
export async function BriefingCard({ className }: { className: string }) {
  const [briefing, evening] = await Promise.all([
    todayReport(BRIEFING_TASK, isTodayBriefing, (output) => 'priorities' in output),
    todayReport(EVENING_TASK, isTodayEveningReport, (output) => 'happened' in output),
  ]);
  // Perché manca il rapporto di oggi: solo se ne manca uno. Una lettura non riuscita toglie il motivo, non la scheda.
  const missing = [briefing, evening].some((report) => report.reachable && !report.output);
  const schedules = missing ? await apiGet<AgentReportSchedulesResponse>('/agent-reports/schedules') : null;
  const skippedToday = (taskKey: string) => (schedules?.kind === 'ok' ? skippedTurnToday(schedules.data.items, taskKey, new Date()) : null);
  const briefingHref = briefing.output && briefing.item ? reportHref(briefing.item.id) : REPORTS_HREF;
  return (
    <HomeCard
      title="Briefing e rapporto della sera di oggi"
      className={className}
      id="briefing-di-oggi"
      action={<HeadLink href={briefingHref}>{briefing.output ? 'Leggi il briefing' : 'Rapporti'}</HeadLink>}
    >
      <div className="home-briefing-pair">
        <section className="home-briefing-part" aria-label="Briefing del mattino">
          <h3 className="report-subtitle">Briefing del mattino</h3>
          {!briefing.reachable ? (
            <Unreachable />
          ) : briefing.output && briefing.item ? (
            <TodaySummary item={briefing.item} status={briefing.output.status} summary={briefing.output.summary} more="Priorità, punti da guardare e suggerimenti" />
          ) : (
            <NoReportToday
              title="Nessun briefing di oggi"
              text="Il briefing del mattino lo scrive il CEO quando lo chiedi tu o all’ora della pianificazione."
              askLabel="Chiedi il briefing"
              skipped={skippedToday(BRIEFING_TASK)}
            />
          )}
        </section>
        <section className="home-briefing-part" aria-label="Rapporto della sera">
          <h3 className="report-subtitle">Rapporto della sera</h3>
          {!evening.reachable ? (
            <Unreachable />
          ) : evening.output && evening.item ? (
            <TodaySummary
              item={evening.item}
              status={evening.output.status}
              summary={evening.output.summary}
              more="Che cosa è successo, che cosa resta aperto e che cosa guardare domani"
            />
          ) : (
            <NoReportToday
              title="Nessun rapporto della sera di oggi"
              text="Il rapporto della sera lo scrive il CEO quando lo chiedi tu o all’ora della pianificazione."
              askLabel="Chiedi il rapporto della sera"
              skipped={skippedToday(EVENING_TASK)}
            />
          )}
        </section>
      </div>
    </HomeCard>
  );
}

interface TodayReport {
  reachable: boolean;
  item: AgentReportListItem | undefined;
  output: { status: SystemReportLevel; summary: string } | null;
}

/** Ultimo rapporto completato di un compito, solo se è di oggi, con la sua sintesi; l'API che non risponde lo dice. */
async function todayReport(
  taskKey: string,
  isToday: (item: AgentReportListItem | undefined, now: Date) => boolean,
  isOfTask: (output: object) => boolean,
): Promise<TodayReport> {
  const latest = await apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${encodeURIComponent(taskKey)}&status=completed&limit=1`);
  if (latest.kind !== 'ok') return { reachable: false, item: undefined, output: null };
  const item = latest.data.items[0];
  if (!isToday(item, new Date()) || !item) return { reachable: true, item, output: null };
  const detail = await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(item.id)}`);
  const output = detail.kind === 'ok' && detail.data.output !== null && isOfTask(detail.data.output) ? detail.data.output : null;
  return {
    reachable: true,
    item,
    output: output && 'status' in output && 'summary' in output ? { status: output.status as SystemReportLevel, summary: output.summary } : null,
  };
}

function TodaySummary({ item, status, summary, more }: { item: AgentReportListItem; status: SystemReportLevel; summary: string; more: string }) {
  return (
    <div className="home-briefing-body">
      <p className="report-note">{MODEL_TEXT_NOTE}</p>
      <p className="home-briefing-level">
        <Pill tone={REPORT_LEVEL[status].tone}>{REPORT_LEVEL[status].label}</Pill>{' '}
        <span className="ui-item-detail">Scritto dal CEO alle {formatDateTime(item.finishedAt)}</span>
      </p>
      <p className="report-plain">{summary}</p>
      <Link href={reportHref(item.id)} className="ui-row-link">
        {more}
      </Link>
    </div>
  );
}

// ——— CRM ———

/** Lead nuovi e trattative aperte come schede interne (al posto degli incarichi del riferimento), con «Nuovo lead». */
export async function CrmCard({ className }: { className: string }) {
  const [fresh, qualifying, open, proposal] = await Promise.all([
    apiGet<ListResponse<LeadResponse>>('/leads?status=new&limit=2'),
    apiGet<ListResponse<LeadResponse>>('/leads?status=qualifying&limit=1'),
    apiGet<ListResponse<OpportunityResponse>>('/opportunities?stage=open&limit=2'),
    apiGet<ListResponse<OpportunityResponse>>('/opportunities?stage=proposal&limit=2'),
  ]);
  const action = <HeadLink href="/crm">Apri il CRM</HeadLink>;
  const add = (
    <Link href="/crm/lead/nuovo" className="home-add">
      <span className="home-add-plus" aria-hidden="true">
        <PlusIcon size={16} />
      </span>
      Nuovo lead
    </Link>
  );
  if (fresh.kind !== 'ok' || qualifying.kind !== 'ok' || open.kind !== 'ok' || proposal.kind !== 'ok') {
    return (
      <HomeCard title="CRM" className={className} action={action}>
        <Unreachable />
        {add}
      </HomeCard>
    );
  }
  // L'API filtra una fase alla volta: le trattative aperte sono le due liste unite, dalla più recente.
  const deals = [...open.data.items, ...proposal.data.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const lead = fresh.data.items[0];
  const shown: Array<{ kind: 'lead'; lead: LeadResponse } | { kind: 'deal'; deal: OpportunityResponse }> = [];
  if (deals[0]) shown.push({ kind: 'deal', deal: deals[0] });
  if (lead) shown.push({ kind: 'lead', lead });
  if (shown.length < 2 && deals[1]) shown.push({ kind: 'deal', deal: deals[1] });
  if (shown.length < 2 && fresh.data.items[1]) shown.push({ kind: 'lead', lead: fresh.data.items[1] });
  const names = await clientNames(shown.flatMap((item) => (item.kind === 'deal' ? [item.deal.clientId] : [])));
  const toQualify = fresh.data.total + qualifying.data.total;
  const dealCount = open.data.total + proposal.data.total;
  return (
    <HomeCard title="CRM" className={className} action={action}>
      {shown.length === 0 ? (
        <EmptyState title="Nessun lead nuovo né trattative aperte">Inserisci un lead quando arriva un contatto commerciale.</EmptyState>
      ) : (
        <ul className="crm-items" aria-label="Lead e trattative">
          {shown.map((item) =>
            item.kind === 'deal' ? (
              <li key={item.deal.id} className="crm-item">
                <span className="crm-item-top">
                  <span className="crm-item-kind">Trattativa</span>
                  <span className="crm-item-source">{names.get(item.deal.clientId) ?? 'Cliente'}</span>
                </span>
                <span className="crm-item-main">
                  <Link href={`/crm/trattative/${item.deal.id}`} className="crm-item-title">
                    {item.deal.title}
                  </Link>
                  <Pill tone={OPPORTUNITY_STAGE[item.deal.stage].tone}>{OPPORTUNITY_STAGE[item.deal.stage].label}</Pill>
                </span>
                <span className="crm-item-foot">
                  <span className="crm-chip">{formatOptionalAmount(item.deal.estimatedValue, item.deal.currency)}</span>
                  <span>{item.deal.expectedCloseDate ? `Chiusura prevista ${formatDate(item.deal.expectedCloseDate)}` : `Aperta il ${formatDate(item.deal.createdAt.slice(0, 10))}`}</span>
                </span>
              </li>
            ) : (
              <li key={item.lead.id} className="crm-item">
                <span className="crm-item-top">
                  <span className="crm-item-kind">Lead</span>
                  <span className="crm-item-source">{LEAD_SOURCE[item.lead.source]}</span>
                </span>
                <span className="crm-item-main">
                  <Link href={`/crm/lead/${item.lead.id}`} className="crm-item-title">
                    {leadTitle(item.lead)}
                  </Link>
                  <Pill tone={LEAD_STATUS[item.lead.status].tone}>{LEAD_STATUS[item.lead.status].label}</Pill>
                </span>
                <span className="crm-item-foot">
                  <span className="crm-chip">Da qualificare</span>
                  <span>Arrivato {formatDateTime(item.lead.receivedAt)}</span>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <p className="crm-counts">
        {countLabel(toQualify, 'lead', 'lead')} da qualificare · {countLabel(dealCount, 'trattativa aperta', 'trattative aperte')}
      </p>
      {add}
    </HomeCard>
  );
}

// ——— Calendario della settimana ———

function groupByDay(deadlines: readonly DeadlineResponse[]): Array<[string, DeadlineResponse[]]> {
  const groups = new Map<string, DeadlineResponse[]>();
  for (const deadline of deadlines) groups.set(deadline.dueOn, [...(groups.get(deadline.dueOn) ?? []), deadline]);
  return [...groups.entries()];
}

/**
 * Calendario: mese, striscia della settimana con oggi nel cerchio e i giorni con scadenze aperte, sotto le scadenze dei
 * prossimi giorni (da oggi), raggruppate per giorno al posto delle fasce orarie del riferimento.
 */
export async function WeekCard({ className }: { className: string }) {
  const today = zonedParts(new Date());
  const todayIso = isoDate(today);
  const from = new Date(Date.UTC(today.year, today.month - 1, today.day - 14)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(today.year, today.month - 1, today.day + 60)).toISOString().slice(0, 10);
  const [range, next] = await Promise.all([
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&from=${from}&to=${to}&limit=${LOOKUP_LIMIT}`),
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&from=${todayIso}&limit=3`),
  ]);
  const marks = range.kind === 'ok' ? deadlineDayMarks(range.data.items, dayHref) : [];
  return (
    <section className={cx('ui-card', 'home-card', className)} aria-label="Calendario">
      <WeekStrip marks={marks} />
      {next.kind !== 'ok' ? (
        <p className="card-note">Scadenze non disponibili: servizio non raggiungibile.</p>
      ) : next.data.items.length === 0 ? (
        <p className="card-note">Nessuna scadenza aperta da oggi in avanti.</p>
      ) : (
        <ul className="agenda-groups" aria-label="Prossime scadenze">
          {groupByDay(next.data.items).map(([day, items]) => (
            <li key={day}>
              <p className="agenda-when">
                <Link href={dayHref(day)} className="ui-row-link">
                  {formatDate(day, 'long')}
                </Link>
              </p>
              <ul className="ui-list agenda-groups">
                {items.map((deadline) => {
                  const href = originHref(deadline.origin);
                  const facts = [DEADLINE_KIND[deadline.kind], deadline.origin?.counterparty ?? null].filter(Boolean).join(' · ');
                  return (
                    <li key={deadline.id} className="agenda-row">
                      <span className="agenda-icon" aria-hidden="true">
                        {kindIcon(deadline.kind, 17)}
                      </span>
                      <span className="agenda-row-text">
                        {href ? (
                          <Link href={href} className="agenda-row-title">
                            {deadline.title}
                          </Link>
                        ) : (
                          <span className="agenda-row-title">{deadline.title}</span>
                        )}
                        <span className="agenda-row-detail">{facts}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <p className="card-note">
        <Link href="/calendario">Apri il calendario del mese</Link>
      </p>
    </section>
  );
}

// ——— Scadenze ———

/** Scadenze aperte, dalla più vecchia (le scadute per prime), in righe come «Today tasks»: la prima in rilievo. */
export async function TasksCard({ className }: { className: string }) {
  const [summary, next] = await Promise.all([deadlineSummary(), apiGet<ListResponse<DeadlineResponse>>('/deadlines?view=open&limit=3')]);
  const action = <HeadLink href="/scadenze">Apri lo scadenzario</HeadLink>;
  if (summary.kind !== 'ok' || next.kind !== 'ok') {
    return (
      <HomeCard title="Scadenze" className={className} action={action}>
        <Unreachable />
      </HomeCard>
    );
  }
  const { counts, today } = summary.data;
  const title = (
    <span className="ui-page-meta">
      {counts.overdue > 0 && <Link href="/scadenze?vista=overdue"><Pill tone="danger">{countLabel(counts.overdue, 'scaduta', 'scadute')}</Pill></Link>}
      {counts.due_soon > 0 && <Link href="/scadenze?vista=due_soon"><Pill tone="orange">{countLabel(counts.due_soon, 'in scadenza', 'in scadenza')}</Pill></Link>}
      {action}
    </span>
  );
  return (
    <HomeCard title="Scadenze" className={className} action={title}>
      {next.data.items.length === 0 ? (
        <EmptyState icon={<DeadlineIcon size={24} />} title="Nessuna scadenza aperta">
          Le scadenze nascono da contratti, abbonamenti, F24 e rate delle fatture, oppure le inserisci a mano nello scadenzario.
        </EmptyState>
      ) : (
        <ul className="task-list" aria-label="Scadenze aperte">
          {next.data.items.map((deadline) => {
            const href = originHref(deadline.origin);
            const when = dueText(deadline.dueOn, today, deadline.state);
            const origin = deadline.origin;
            return (
              <li key={deadline.id} className="task-row">
                <span className="task-main">
                  {href ? (
                    <Link href={href} className="task-title">
                      {deadline.title}
                    </Link>
                  ) : (
                    <Link href={dayHref(deadline.dueOn)} className="task-title">
                      {deadline.title}
                    </Link>
                  )}
                  <span className="task-sub">{formatDate(deadline.dueOn, 'long')}</span>
                </span>
                <span className="task-col">
                  <span className="task-label">Tipo</span>
                  <span className="task-value">{DEADLINE_KIND[deadline.kind]}</span>
                </span>
                <DeadlineStatePill deadline={deadline} />
                <span className="task-side">
                  {when && <span className={`task-when-${deadline.state}`}>{when}</span>}
                  {origin?.amount ? <span>{formatAmount(origin.amount, origin.currency ?? 'EUR')}</span> : origin?.counterparty ? <span>{origin.counterparty}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {next.data.total > next.data.items.length && (
        <p className="card-note">
          Le prime {next.data.items.length} di {countLabel(next.data.total, 'scadenza aperta', 'scadenze aperte')}.
        </p>
      )}
    </HomeCard>
  );
}

// ——— Approvazioni (la scheda piena di colore) ———

export async function ApprovalsCard({ className }: { className: string }) {
  const summary = await apiGet<ApprovalSummaryResponse>('/approvals/summary');
  let text: string;
  if (summary.kind !== 'ok') text = UNREACHABLE_MESSAGE;
  else if (summary.data.pending > 0) text = `${countLabel(summary.data.pending, 'richiesta di consenso attende', 'richieste di consenso attendono')} la tua decisione.`;
  else if (summary.data.approvedUsable > 0) text = `Nessuna richiesta in attesa; ${countLabel(summary.data.approvedUsable, 'consenso dato non ancora usato', 'consensi dati non ancora usati')}.`;
  else text = 'Nessuna richiesta di consenso in attesa: le azioni L2 aspettano qui la tua decisione.';
  return (
    <section className={className} aria-labelledby="home-approvazioni">
      <Illustration name="approvazioni" className="home-approvals-art" tone="on-base" />
      <h2 className="home-approvals-title" id="home-approvazioni">
        Approvazioni
      </h2>
      <p className="home-approvals-text" role={summary.kind !== 'ok' ? 'alert' : undefined}>
        {text}
      </p>
      <Link href="/approvazioni" className={buttonClass('dark', 'sm')}>
        Apri le approvazioni
      </Link>
    </section>
  );
}

// ——— Anelli delle fatture ———

function RingCard({
  kicker,
  tone,
  title,
  paid,
  total,
  open,
  openLabel,
  reversed,
  href,
}: {
  kicker: string;
  tone: 'success' | 'warning';
  title: string;
  paid: number;
  /** Fatture contate nell'anello: le stornate sono escluse. */
  total: number;
  open: number;
  openLabel: string;
  /** Fatture stornate (`reversed`): né pagate né da pagare, dette a parte. */
  reversed: number;
  href: string;
}) {
  const percent = total > 0 ? Math.round((paid / total) * 100) : 0;
  return (
    <section className="ui-card ring-card" aria-label={title}>
      <div className="ring-top">
        {total > 0 ? (
          <Ring size="sm" value={paid / total} label={`${percent}%`} caption={`${paid} pagate su ${total}`} tone={tone} />
        ) : (
          <span className="ring-count" aria-hidden="true">0</span>
        )}
        <span className="ring-heading">
          <span className={`ring-kicker ring-kicker-${tone}`}>{kicker}</span>
          <Link href={href} className="ring-title ui-row-link">
            {title}
          </Link>
        </span>
      </div>
      <div className="ring-foot">
        <span className="ring-facts">
          {total > 0 ? (
            <>
              <span>Pagate {paid} su {total}</span>
              <span>{countLabel(open, openLabel, openLabel)}</span>
              {reversed > 0 ? <span>{countLabel(reversed, 'stornata', 'stornate')}, non contate</span> : null}
            </>
          ) : reversed > 0 ? (
            <span>{countLabel(reversed, 'stornata', 'stornate')}, nessuna da contare</span>
          ) : (
            <span>Nessuna fattura importata</span>
          )}
        </span>
      </div>
    </section>
  );
}

/**
 * Fatture emesse e ricevute (note di credito escluse): quota pagata sul totale. I numeri sono conteggi dell'API
 * (totale, pagate e stornate secondo lo stato calcolato dall'API); l'anello li rappresenta soltanto. Le stornate non
 * sono né pagate né da incassare o da pagare: escluse dal totale dell'anello e dette a parte.
 */
export async function InvoiceRings() {
  const count = (query: string) => apiGet<ListResponse<InvoiceResponse>>(`/invoices?documentType=invoice&${query}&limit=1`);
  const [issued, issuedPaid, issuedReversed, received, receivedPaid, receivedReversed] = await Promise.all([
    count('direction=issued'),
    count('direction=issued&paymentStatus=paid'),
    count('direction=issued&paymentStatus=reversed'),
    count('direction=received'),
    count('direction=received&paymentStatus=paid'),
    count('direction=received&paymentStatus=reversed'),
  ]);
  if (
    issued.kind !== 'ok' ||
    issuedPaid.kind !== 'ok' ||
    issuedReversed.kind !== 'ok' ||
    received.kind !== 'ok' ||
    receivedPaid.kind !== 'ok' ||
    receivedReversed.kind !== 'ok'
  ) {
    return (
      <div className="ui-card ring-card">
        <Unreachable />
      </div>
    );
  }
  return (
    <div className="home-rings">
      <RingCard
        kicker="Emesse"
        tone="success"
        title="Fatture emesse"
        paid={issuedPaid.data.total}
        total={issued.data.total - issuedReversed.data.total}
        open={issued.data.total - issuedReversed.data.total - issuedPaid.data.total}
        openLabel="da incassare"
        reversed={issuedReversed.data.total}
        href="/fatture?tipo=invoice"
      />
      <RingCard
        kicker="Ricevute"
        tone="warning"
        title="Fatture ricevute"
        paid={receivedPaid.data.total}
        total={received.data.total - receivedReversed.data.total}
        open={received.data.total - receivedReversed.data.total - receivedPaid.data.total}
        openLabel="da pagare"
        reversed={receivedReversed.data.total}
        href="/fatture?verso=received&tipo=invoice"
      />
    </div>
  );
}

// ——— Prossima scadenza ———

/** La prossima scadenza da oggi (al posto della riunione del riferimento), con i suoi comandi veri. */
export async function NextDeadlineCard({ className }: { className: string }) {
  const todayIso = isoDate(zonedParts(new Date()));
  const [next, summary] = await Promise.all([
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&from=${todayIso}&limit=1`),
    deadlineSummary(),
  ]);
  if (next.kind !== 'ok') {
    return (
      <HomeCard title="Prossima scadenza" className={className}>
        <Unreachable />
      </HomeCard>
    );
  }
  const deadline = next.data.items[0];
  if (!deadline) {
    return (
      <HomeCard title="Prossima scadenza" className={className}>
        <p className="card-note">Nessuna scadenza aperta da oggi in avanti.</p>
      </HomeCard>
    );
  }
  const href = originHref(deadline.origin);
  const today = summary.kind === 'ok' ? summary.data.today : todayIso;
  const when = dueText(deadline.dueOn, today, deadline.state);
  const origin = deadline.origin;
  const facts = [
    DEADLINE_KIND[deadline.kind],
    origin?.counterparty ?? null,
    origin?.amount ? formatAmount(origin.amount, origin.currency ?? 'EUR') : null,
  ].filter(Boolean);
  return (
    <HomeCard title={deadline.title} className={className} action={<HeadLink href={dayHref(deadline.dueOn)}>Nello scadenzario</HeadLink>}>
      <p className="next-when">
        <span className="watch-dot" aria-hidden="true" />
        {formatDate(deadline.dueOn, 'long')}
        {when ? ` · ${when}` : ''}
      </p>
      <div className="next-body">
        <p className="next-text">{facts.join(' · ')}</p>
        <div className="next-actions">
          {href && (
            <Link href={href} className={buttonClass('secondary', 'sm')}>
              Apri l&apos;origine
            </Link>
          )}
          <DeadlineActions deadline={deadline} />
        </div>
      </div>
    </HomeCard>
  );
}
