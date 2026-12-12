// Rapporti degli agenti visti dall'interfaccia (il briefing del mattino e il rapporto della sera del CEO, il rapporto tecnico del CTO, la
// qualificazione di un lead, lo smistamento della posta e la bozza d'offerta del CMO, la stima del CTO e il parere del
// CFO su una trattativa): compiti,
// stati, esiti, ragioni per cui non partirebbe, aree e gravità del rapporto, gruppi e campi dei dati inviati al modello,
// in parole. Qui non si decide nulla: chi scriverebbe il rapporto, se partirebbe e perché no lo dice l'API
// (`/agent-reports/preflight`), con la stessa decisione della porta d'ingresso dei modelli. Logica pura, provata in
// agent-report-labels.test.ts.
import type {
  InitiativeOpinionTaskKey,
  AgentReportBlocker,
  AgentReportListItem,
  AgentReportOutcomeCode,
  AgentReportPreflightCandidate,
  AgentReportPreflightResponse,
  AgentReportRouteState,
  AgentReportStatus,
  AgentReportTaskKey,
  BriefingArea,
  SchedulableReportTaskKey,
  BriefingDataGroup,
  FinanceMeasure,
  ModelBudgetDenyCode,
  ModelDataRegion,
  ModelRouteValue,
  SystemReportArea,
  SystemReportDataGroup,
  SystemReportLevel,
  SystemReportSeverity,
} from '@iconweave/contracts';
import { AGENT_TASK_UPDATE_TASK_KEYS, type AgentTaskUpdateTaskKey, isAgentTaskUpdateTaskKey, MODEL_BUDGET_DENY_CODE_VALUES } from '@iconweave/contracts';
import { DEADLINE_KIND } from './accounting-labels';
import { TASK_UPDATE_DATA_GROUP_TEXT, TASK_UPDATE_DATA_SCOPE_NOTE, TASK_UPDATE_FACT_FIELD_TEXT, taskUpdateValueText } from './agent-task-labels';
import { zonedParts } from './calendar';
import type { Label } from './crm-labels';
import { formatEuro, measureText, REASON_SHORT, SIGNAL_TITLE } from './finance-labels';
import { countLabel, formatDate, formatDateTime } from './format';
import { AGENT_BUDGET_HREF, BUDGET_DENY_FIX, BUDGET_DENY_TEXT, BUDGET_DENY_TITLE, BUDGET_HREF, eurText } from './model-budget-labels';
import {
  CMO_MODEL_HREF,
  LEAD_DATA_GROUP_TEXT,
  LEAD_DATA_SCOPE_NOTE,
  LEAD_FACT_FIELD_TEXT,
  LEAD_TASK,
  leadFactsSentence,
  leadValueText,
} from './lead-qualification-labels';
import {
  MAIL_DATA_GROUP_TEXT,
  MAIL_DATA_SCOPE_NOTE,
  MAIL_FACT_FIELD_TEXT,
  MAIL_TASK,
  mailFactsSentence,
  mailTriageValueText,
  POSTA_HREF,
} from './mail-triage-labels';
import {
  CATALOG_HREF,
  OFFER_DATA_GROUP_TEXT,
  OFFER_DATA_SCOPE_NOTE,
  OFFER_FACT_FIELD_TEXT,
  OFFER_TASK,
  offerFactsSentence,
  offerValueText,
} from './offer-draft-labels';
import {
  ESTIMATE_DATA_GROUP_TEXT,
  ESTIMATE_DATA_SCOPE_NOTE,
  ESTIMATE_FACT_FIELD_TEXT,
  ESTIMATE_TASK,
  estimateFactsSentence,
  estimateValueText,
} from './offer-estimate-labels';
import {
  CFO_MODEL_HREF,
  marginNotAvailableText,
  REVIEW_DATA_GROUP_TEXT,
  REVIEW_DATA_SCOPE_NOTE,
  REVIEW_FACT_FIELD_TEXT,
  REVIEW_TASK,
  reviewFactsSentence,
  reviewValueText,
} from './offer-review-labels';
import {
  ASSESSMENT_DATA_GROUP_TEXT,
  ASSESSMENT_DATA_SCOPE_NOTE,
  ASSESSMENT_FACT_FIELD_TEXT,
  ASSESSMENT_TASK,
  assessmentFactsSentence,
  assessmentMarginNotAvailableText,
  assessmentValueText,
} from './offer-assessment-labels';
import {
  EVENING_AREA_TEXT,
  EVENING_DATA_GROUP_TEXT,
  EVENING_DATA_SCOPE_NOTE,
  EVENING_FACT_FIELD_TEXT,
  EVENING_TASK,
  eveningAreaText,
  eveningValueText,
} from './evening-report-labels';
import { PLANNING_DATA_GROUP_TEXT, PLANNING_DATA_SCOPE_NOTE, PLANNING_TASK, planningFieldText, planningValueText } from './task-planning-labels';
import {
  COMMENTARY_DATA_GROUP_TEXT,
  COMMENTARY_DATA_SCOPE_NOTE,
  COMMENTARY_FACT_FIELD_TEXT,
  COMMENTARY_TASK,
  commentaryFactsSentence,
  commentaryValueText,
} from './cfo-commentary-labels';
import {
  RND_MODEL_HREF,
  WEEKLY_DATA_GROUP_TEXT,
  WEEKLY_DATA_SCOPE_NOTE,
  WEEKLY_FACT_FIELD_TEXT,
  WEEKLY_REVIEW_TASK,
  weeklyValueText,
} from './weekly-review-labels';
import {
  DOSSIER_CLOSED_TEXT,
  DOSSIER_DATA_GROUP_TEXT,
  DOSSIER_DATA_SCOPE_NOTE,
  DOSSIER_FACT_FIELD_TEXT,
  dossierFactsSentence,
  dossierValueText,
  INITIATIVE_DOSSIER_TASK,
} from './initiative-dossier-labels';
import {
  CEO_RECOMMENDATION_TASK,
  CFO_REVIEW_TASK,
  CMO_REVIEW_TASK,
  CTO_REVIEW_TASK,
  isOpinionTask,
  OPINION_CLOSED_TEXT,
  OPINION_DATA_GROUP_TEXT,
  OPINION_DATA_SCOPE_NOTE,
  OPINION_FACT_FIELD_TEXT,
  opinionFactsSentence,
  opinionValueText,
} from './initiative-review-labels';
import { agentText, CHATGPT_REAUTHORIZE_COMMAND, dataClassText, REGION_TEXT, regionPlace, ROLE_TEXT, ROUTE_TEXT } from './model-labels';

export const SYSTEM_REPORT_TASK = 'cto.system_report';
export const BRIEFING_TASK = 'ceo.briefing';
export const REPORTS_HREF = '/rapporti';
export const reportHref = (id: string): string => `${REPORTS_HREF}/${encodeURIComponent(id)}`;
export const modelCallHref = (id: string): string => `/impostazioni/modelli/chiamate/${encodeURIComponent(id)}`;
export const catalogEntryHref = (id: string): string => `/impostazioni/modelli/catalogo/${encodeURIComponent(id)}`;
export const CTO_MODEL_HREF = '/impostazioni/modelli/cto';
export const CEO_MODEL_HREF = '/impostazioni/modelli/ceo';
export { RND_MODEL_HREF, WEEKLY_REVIEW_TASK };
export { ASSESSMENT_TASK, CFO_MODEL_HREF, COMMENTARY_TASK, EVENING_AREA_TEXT, EVENING_TASK, CMO_MODEL_HREF, ESTIMATE_TASK, LEAD_TASK, MAIL_TASK, OFFER_TASK, REVIEW_TASK };

/** Nota fissa sopra ogni rapporto. */
export const MODEL_TEXT_NOTE = 'È un testo scritto da un modello: verificalo; il sistema non lo usa per decidere nulla.';

/** Che cosa parte verso il modello con il rapporto tecnico, sempre detto con le stesse parole. */
export const DATA_SCOPE_NOTE = 'solo conteggi, stati e codici: nessun nome, email, importo o testo';

/** Che cosa parte verso il modello con il briefing del mattino. */
export const BRIEFING_DATA_SCOPE_NOTE =
  'solo conteggi, stati, codici, date, ore e somme in euro: nessun nome, email, oggetto, numero di documento, partita IVA, nota o testo';

// ——— Stati ———

export const REPORT_STATUS: Readonly<Record<AgentReportStatus, Label & { text: string }>> = {
  queued: { label: 'In coda', tone: 'medium', text: 'Chiesto: il worker non l’ha ancora preso in carico. Se il worker non è avviato, resta in coda e dopo un’ora si chiude da sé.' },
  running: { label: 'In preparazione', tone: 'medium', text: 'Il worker ha letto i dati e il modello sta scrivendo il rapporto.' },
  completed: { label: 'Completato', tone: 'success', text: 'Il modello ha risposto e il rapporto ha passato il controllo della forma.' },
  failed: { label: 'Non riuscito', tone: 'danger', text: 'Nessun rapporto: la chiamata non è riuscita o la risposta non era valida.' },
  denied: { label: 'Negato', tone: 'neutral', text: 'Negato prima di partire dai controlli deterministici: nessuna richiesta al modello.' },
};

export const isActiveReport = (status: AgentReportStatus): boolean => status === 'queued' || status === 'running';

/** Stato scritto nel rapporto dal modello: in parole e con un'icona (non solo il colore). */
export const REPORT_LEVEL: Readonly<Record<SystemReportLevel, Label & { text: string; icon: 'check' | 'attention' | 'alert' }>> = {
  ok: { label: 'Tutto in ordine', tone: 'success', text: 'Secondo il modello non c’è niente da guardare.', icon: 'check' },
  attention: { label: 'Da guardare', tone: 'warning', text: 'Secondo il modello qualcosa va guardato.', icon: 'attention' },
  critical: { label: 'Critico', tone: 'danger', text: 'Secondo il modello c’è un problema serio.', icon: 'alert' },
};

export const SEVERITY: Readonly<Record<SystemReportSeverity, Label & { icon: 'info' | 'attention' | 'alert' }>> = {
  critical: { label: 'Critico', tone: 'danger', icon: 'alert' },
  warning: { label: 'Attenzione', tone: 'warning', icon: 'attention' },
  info: { label: 'Informazione', tone: 'neutral', icon: 'info' },
};

/** Ordine delle osservazioni: prima le più gravi. */
export const SEVERITY_ORDER: readonly SystemReportSeverity[] = ['critical', 'warning', 'info'];

/** Osservazioni ordinate per gravità, a parità nell'ordine del rapporto. */
export function sortFindings<T extends { severity: SystemReportSeverity }>(findings: readonly T[]): T[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.finding.severity) - SEVERITY_ORDER.indexOf(b.finding.severity) || a.index - b.index)
    .map(({ finding }) => finding);
}

export const AREA_TEXT: Readonly<Record<SystemReportArea, string>> = {
  emergency_stop: 'Arresto di emergenza',
  fatture_in_cloud: 'Fatture in Cloud',
  mail_read: 'Lettura della posta',
  mail_send: 'Invio di email',
  calendar: 'Calendario',
  telegram: 'Telegram',
  models: 'Modelli',
  ledger: 'Registro delle azioni',
  approvals: 'Consensi',
  notifications: 'Notifiche',
  deadlines: 'Scadenze',
  general: 'Sistema in generale',
};

export const areaText = (area: string): string => (Object.hasOwn(AREA_TEXT, area) ? AREA_TEXT[area as SystemReportArea] : area);

// ——— Esiti ———

/** Che cosa fare, con il rimando che lo risolve (pagina dell'interfaccia o comando nel terminale del proprietario). */
export interface ReportFix {
  text: string;
  href?: string;
  linkLabel?: string;
  command?: string;
}

export interface OutcomeExplanation {
  title: string;
  text: string;
  fix: ReportFix;
}

const RETRY: ReportFix = { text: 'Riprova più tardi chiedendo un nuovo rapporto: il sistema non riprova da solo.' };
const CATALOG_FIX: ReportFix = { text: 'Controlla la voce nel catalogo dei modelli.', href: '/impostazioni/modelli/catalogo', linkLabel: 'Catalogo dei modelli' };
const CONNECTIONS_FIX: ReportFix = { text: 'Guarda i collegamenti dei modelli e i passi per configurare la strada nel worker.', href: '/impostazioni/modelli', linkLabel: 'Modelli degli agenti' };

/** Agente del compito, per le frasi degli esiti: nome e pagina del suo modello. */
export interface ReportAgentText {
  name: string;
  modelHref: string;
}

/** Ogni codice d'esito di un rapporto negato o non riuscito, in parole, con che cosa fare, per l'agente del compito. */
export function outcomeTexts(agent: ReportAgentText): Readonly<Record<AgentReportOutcomeCode, OutcomeExplanation>> {
  const MODELS_FIX: ReportFix = { text: `Controlla il modello del ${agent.name}.`, href: agent.modelHref, linkLabel: `Modello del ${agent.name}` };
  return {
    EMERGENCY_STOP: {
      title: 'Arresto di emergenza attivo',
      text: 'L’arresto di emergenza era attivo: nessuna chiamata è partita.',
      fix: { text: 'Quando l’arresto è tolto, chiedi un nuovo rapporto.', href: '/impostazioni', linkLabel: 'Arresto di emergenza' },
    },
    AGENT_INACTIVE: {
      title: 'Agente disattivato',
      text: `Il ${agent.name} è disattivato (o non registrato in questa azienda): nessuna chiamata è partita.`,
      fix: { text: 'Controlla l’agente nelle Impostazioni.', href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' },
    },
    TASK_UNKNOWN: {
      title: 'Compito non registrato',
      text: 'Il compito del rapporto non è registrato nel codice: è un difetto del programma, non dei dati.',
      fix: { text: 'Segnalalo: nessuna impostazione lo risolve.' },
    },
    TASK_NOT_OF_AGENT: {
      title: 'Compito di un altro agente',
      text: 'Il compito non appartiene all’agente che doveva scriverlo: è un difetto del programma.',
      fix: { text: 'Segnalalo: nessuna impostazione lo risolve.' },
    },
    MODEL_NOT_ASSIGNED: { title: 'Nessun modello assegnato', text: `Il ${agent.name} non ha un modello: nessuna chiamata è partita.`, fix: { ...MODELS_FIX, text: `Assegna un modello al ${agent.name}.` } },
    MODEL_INACTIVE: { title: 'Voce disattivata', text: `La voce del catalogo assegnata al ${agent.name} è disattivata.`, fix: { ...MODELS_FIX, text: `Riattiva la voce o assegna un altro modello al ${agent.name}.` } },
    MODEL_REGION_UNKNOWN: { title: 'Regione non calcolabile', text: 'Il sistema non sa calcolare dove la voce tratta i dati, quindi non la usa.', fix: CATALOG_FIX },
    MODEL_CAPABILITY_MISSING: {
      title: 'Mancano le risposte strutturate',
      text: 'Il rapporto chiede risposte strutturate (JSON controllato) e la voce assegnata non le ha.',
      fix: { ...CATALOG_FIX, text: 'Indica la capacità nella voce, se il modello la offre, o assegna un altro modello.' },
    },
    MODEL_DATA_CLASS_DENIED: {
      title: 'Regione non ammessa',
      text: 'La classe dei dati del rapporto non ammette la regione della voce assegnata.',
      fix: { ...MODELS_FIX, text: `Assegna al ${agent.name} un modello che tratta i dati in una regione ammessa.` },
    },
    PROVIDER_NOT_CONFIGURED: {
      title: 'Strada non configurata',
      text: 'Il worker non ha le credenziali della strada della voce (o del suo endpoint): nessuna richiesta è partita.',
      fix: CONNECTIONS_FIX,
    },
    RATE_LIMITED: {
      title: 'Troppe richieste',
      text: 'Il fornitore ha rifiutato la richiesta per troppe richieste o per l’uso esaurito; anche la riserva, se c’era, non è riuscita.',
      fix: RETRY,
    },
    OVERLOADED: { title: 'Fornitore sovraccarico', text: 'Il fornitore era sovraccarico e non ha risposto.', fix: RETRY },
    TIMEOUT: { title: 'Tempo scaduto', text: 'Il modello non ha risposto entro il tempo massimo.', fix: RETRY },
    CONTEXT_TOO_LONG: {
      title: 'Dati troppo lunghi',
      text: 'I dati superano il contesto che la voce accetta.',
      fix: { ...MODELS_FIX, text: `Assegna al ${agent.name} un modello con un contesto più ampio.` },
    },
    AUTH: {
      title: 'Credenziali rifiutate',
      text: 'Il fornitore ha rifiutato le credenziali del worker.',
      fix: { ...CONNECTIONS_FIX, text: 'Controlla le credenziali della strada nel .env del worker (mai qui) e riavvialo.' },
    },
    INVALID_REQUEST: {
      title: 'Richiesta rifiutata',
      text: 'Il fornitore ha rifiutato la richiesta (per esempio un identificativo del modello che non riconosce).',
      fix: { ...CATALOG_FIX, text: 'Controlla l’identificativo del modello nella voce del catalogo.' },
    },
    NETWORK: { title: 'Rete non raggiungibile', text: 'Il worker non è riuscito a raggiungere il fornitore.', fix: RETRY },
    OUTPUT_INVALID: {
      title: 'Risposta non valida',
      text: 'Il modello ha risposto in una forma non valida: nulla è stato salvato del suo testo.',
      fix: { text: 'Chiedi un nuovo rapporto; se si ripete, prova un altro modello.', href: agent.modelHref, linkLabel: `Modello del ${agent.name}` },
    },
    UNKNOWN: { title: 'Errore inatteso', text: 'Errore inatteso durante la chiamata al modello.', fix: { text: 'Controlla i log del worker, poi chiedi un nuovo rapporto.' } },
    MODEL_REFUSED: {
      title: 'Il modello ha rifiutato',
      text: 'Il modello ha rifiutato di rispondere: nulla è stato salvato.',
      fix: { text: 'Chiedi un nuovo rapporto; se si ripete, prova un altro modello.', href: agent.modelHref, linkLabel: `Modello del ${agent.name}` },
    },
    LEASE_EXPIRED: {
      title: 'Interrotto a metà',
      text: 'Il lavoro si è interrotto a metà (worker fermato o chiamata troppo lunga). Il sistema non riprova da solo: un secondo tentativo sarebbe una seconda chiamata.',
      fix: { text: 'Controlla che il worker sia avviato, poi chiedi un nuovo rapporto. La chiamata partita resta nel registro.' },
    },
    WORKER_STOPPED: {
      title: 'Interrotto dall’arresto del worker',
      text: 'Il worker si è fermato in ordine (riavvio o aggiornamento) mentre il rapporto era in preparazione: è stato chiuso subito, senza un nuovo tentativo. La chiamata al modello eventualmente partita resta nel registro con la sua prenotazione.',
      fix: { text: 'Usa «Chiedi di nuovo»: parte un rapporto nuovo, collegato a questo, dopo la tua conferma.', href: '/impostazioni/ripresa', linkLabel: 'Apri Ripresa' },
    },
    WORKER_LOST: {
      title: 'Interrotto: worker perso',
      text: 'Il worker ha smesso di dare segni di vita per oltre un minuto (arresto imprevisto) mentre il rapporto era in preparazione: è stato chiuso senza un nuovo tentativo. La chiamata al modello eventualmente partita resta nel registro con la sua prenotazione.',
      fix: { text: 'Controlla che il worker sia avviato, poi usa «Chiedi di nuovo».', href: '/impostazioni/ripresa', linkLabel: 'Apri Ripresa' },
    },
    QUEUE_EXPIRED: {
      title: 'Mai partito',
      text: 'È rimasto in coda oltre un’ora: il worker non l’ha mai preso in carico.',
      fix: { text: 'Avvia il worker (pnpm dev:worker), poi chiedi un nuovo rapporto.', command: 'pnpm dev:worker' },
    },
    INPUT_TOO_LARGE: {
      title: 'Dati oltre la misura',
      text: 'I dati letti superano la misura massima dichiarata per il compito: nessuna chiamata è partita, così il costo resta entro la prenotazione.',
      fix: { text: 'È un limite del programma, non un errore dei dati: segnalalo.' },
    },
    ...budgetOutcomes(),
    SUBJECT_MISSING: {
      title: 'Lead non più leggibile',
      text: 'Il lead da qualificare non si leggeva più in questa azienda: nessuna chiamata è partita.',
      fix: { text: 'Controlla il lead nel CRM, poi chiedi una nuova qualificazione.', href: '/crm', linkLabel: 'CRM' },
    },
    SUBJECT_NOT_PENDING: {
      title: 'Candidato già deciso',
      text: 'Il candidato della posta era già stato accettato o scartato: lo smistamento non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: la decisione è già presa.', href: POSTA_HREF, linkLabel: 'Posta' },
    },
    SUBJECT_CLOSED: {
      title: 'Trattativa chiusa',
      text: 'La trattativa era già chiusa (vinta o persa): la bozza d’offerta non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: la trattativa è chiusa.', href: '/crm/trattative', linkLabel: 'Trattative' },
    },
    CATALOG_EMPTY: {
      title: 'Listino vuoto',
      text: 'Nel listino non c’era nessuna voce attiva nella valuta della trattativa: il CMO non ha da dove scegliere e nessuna chiamata è partita.',
      fix: { text: 'Aggiungi o riattiva le voci del listino, poi chiedi una nuova bozza.', href: CATALOG_HREF, linkLabel: 'Listino' },
    },
    CATALOG_TOO_LARGE: {
      title: 'Listino troppo lungo',
      text: 'Il listino attivo nella valuta della trattativa aveva più di 100 voci: non si manda al modello e nessuna chiamata è partita.',
      fix: { text: 'Disattiva le voci che non usi più, poi chiedi una nuova bozza.', href: CATALOG_HREF, linkLabel: 'Listino' },
    },
    MARGIN_NOT_AVAILABLE: {
      title: 'Margine non calcolato',
      text: 'Il margine dell’ultima versione dell’offerta non si calcolava più (costo giornaliero, stima del CTO o tipo delle righe): il parere o la valutazione non hanno numeri su cui lavorare e nessuna chiamata è partita.',
      fix: { text: 'Controlla il margine nella scheda della trattativa, poi chiedi di nuovo.', href: '/crm/trattative', linkLabel: 'Trattative' },
    },
    NOTHING_TO_REVIEW: {
      title: 'Nessuna iniziativa da esaminare',
      text: 'Non c’era nessuna iniziativa aperta né chiusa negli ultimi 7 giorni: la rassegna non ha nulla da leggere e nessuna chiamata è partita.',
      fix: { text: 'Quando c’è un’iniziativa autorizzata, in corso, bloccata o in revisione, chiedi una nuova rassegna.', href: '/iniziative', linkLabel: 'Iniziative' },
    },
    SUBJECT_NOT_OPEN: {
      title: 'Compito non ancora accettato',
      text: 'Il compito era ancora una proposta da accettare: nessun aggiornamento e nessuna chiamata è partita.',
      fix: { text: 'Accetta o rifiuta la proposta dalla scheda del compito.', href: '/compiti', linkLabel: 'Compiti' },
    },
    SUBJECT_AGENT_MISMATCH: {
      title: 'Compito di un altro agente',
      text: 'Il compito era stato affidato a un altro agente: questo aggiornamento non serve e nessuna chiamata è partita.',
      fix: { text: 'Chiedi l’aggiornamento dalla scheda del compito, all’agente di adesso.', href: '/compiti', linkLabel: 'Compiti' },
    },
    DELEGATION_NOT_VALID: {
      title: 'Delega non valida',
      text: 'Il CEO aveva aperto il compito con una delega che non vale più: l’aggiornamento del battito è stato negato e nessuna chiamata è partita.',
      fix: { text: 'Prendi in carico il compito dalla sua scheda per farlo proseguire.', href: '/compiti', linkLabel: 'Compiti' },
    },
    TASK_BUDGET_REACHED: {
      title: 'Tetto del compito raggiunto',
      text: 'La chiamata avrebbe superato il tetto di spesa del compito aperto con una delega: non è partita.',
      fix: { text: 'Prendi in carico il compito e alza il suo tetto, oppure chiedi l’aggiornamento a mano.', href: '/compiti', linkLabel: 'Compiti' },
    },
    CHAIN_BUDGET_REACHED: {
      title: 'Tetto della catena raggiunto',
      text: 'La chiamata avrebbe superato il residuo del tetto della catena commerciale: non è partita e la catena si è fermata.',
      fix: { text: 'Se vuoi proseguire, avvia una nuova catena con un tetto più alto, oppure chiedi i passi a mano dalla trattativa.' },
    },
    CHAIN_CANCELLED: {
      title: 'Catena annullata',
      text: 'Hai annullato la catena commerciale prima che questo passo partisse: nessuna chiamata è partita.',
      fix: { text: 'Se ti serve, chiedi il rapporto a mano dalla trattativa.' },
    },
    INPUT_INVALID: {
      title: 'Dati fuori forma',
      text: 'I dati letti non rispettavano la forma chiusa prevista: nulla è partito verso il modello.',
      fix: { text: 'È un difetto del programma, non dei dati: segnalalo.' },
    },
  };
}

/** Rifiuto del tetto di spesa: la pagina della spesa, o il catalogo per valuta e costo non limitabile. */
function budgetFix(code: ModelBudgetDenyCode): ReportFix {
  if (code === 'BUDGET_CURRENCY_UNSUPPORTED' || code === 'BUDGET_COST_UNBOUNDED') {
    return { ...CATALOG_FIX, text: BUDGET_DENY_FIX[code] };
  }
  if (code === 'BUDGET_AGENT_MONTH_EXCEEDED') return { text: BUDGET_DENY_FIX[code], href: AGENT_BUDGET_HREF, linkLabel: 'Tetto per agente' };
  return { text: BUDGET_DENY_FIX[code], href: BUDGET_HREF, linkLabel: 'Spesa dei modelli' };
}

/** Esiti dei rifiuti del tetto: nessuna chiamata è partita, nulla è stato speso. */
function budgetOutcomes(): Record<ModelBudgetDenyCode, OutcomeExplanation> {
  const out = {} as Record<ModelBudgetDenyCode, OutcomeExplanation>;
  for (const code of MODEL_BUDGET_DENY_CODE_VALUES) {
    out[code] = {
      title: BUDGET_DENY_TITLE[code],
      text: `Nessuna chiamata è partita: ${BUDGET_DENY_TEXT[code]}. Anche la riserva, se c’era, è stata negata.`,
      fix: budgetFix(code),
    };
  }
  return out;
}

export const CTO_TEXT: ReportAgentText = { name: 'CTO', modelHref: CTO_MODEL_HREF };
export const CEO_TEXT: ReportAgentText = { name: 'CEO', modelHref: CEO_MODEL_HREF };
export const CMO_TEXT: ReportAgentText = { name: 'CMO', modelHref: CMO_MODEL_HREF };
export const CFO_TEXT: ReportAgentText = { name: 'CFO', modelHref: CFO_MODEL_HREF };
/** L'agente della Ricerca: nelle frasi «il modello della Ricerca» si legge «del Ricerca», quindi il nome è «R&D». */
export const RND_TEXT: ReportAgentText = { name: 'R&D', modelHref: RND_MODEL_HREF };

/** Esiti con le parole del rapporto tecnico del CTO. */
export const OUTCOME_TEXT = outcomeTexts(CTO_TEXT);

/**
 * Esito in parole, con le parole dell'agente del compito (predefinito: il rapporto tecnico del CTO); il limite d'uso
 * del piano ChatGPT si dice per quello che è. Un codice che l'interfaccia non conosce si dice per quello che è.
 */
export function outcomeExplanation(code: string | null, route: ModelRouteValue | null = null, taskKey: string = SYSTEM_REPORT_TASK): OutcomeExplanation | null {
  if (code === null) return null;
  const agent = reportTask(taskKey).agent;
  const texts = outcomeTexts(agent);
  if (code === 'RATE_LIMITED' && route === 'openai_chatgpt') {
    return {
      title: 'Uso del piano esaurito',
      text: 'L’uso incluso nel piano ChatGPT è finito: il sistema non riprova con ChatGPT e la riserva, se c’era, non è riuscita.',
      fix: { text: `Riprova quando il piano si rinnova, o assegna al ${agent.name} una riserva su un’altra strada.`, href: agent.modelHref, linkLabel: `Modello del ${agent.name}` },
    };
  }
  if (code === 'AUTH' && route === 'openai_chatgpt') {
    return { ...texts.AUTH, fix: { text: 'Rifai l’accesso nel tuo terminale:', command: CHATGPT_REAUTHORIZE_COMMAND } };
  }
  if (code === 'SUBJECT_MISSING' && taskKey === MAIL_TASK) {
    return {
      title: 'Candidato non più leggibile',
      text: 'Il candidato della posta da smistare non si leggeva più in questa azienda: nessuna chiamata è partita.',
      fix: { text: 'Controlla la posta, poi chiedi un nuovo smistamento.', href: POSTA_HREF, linkLabel: 'Posta' },
    };
  }
  if (code === 'SUBJECT_CLOSED' && taskKey === ESTIMATE_TASK) {
    return {
      title: 'Trattativa chiusa',
      text: 'La trattativa era già chiusa (vinta o persa): la stima non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: la trattativa è chiusa.', href: '/crm/trattative', linkLabel: 'Trattative' },
    };
  }
  if (code === 'SUBJECT_CLOSED' && taskKey === REVIEW_TASK) {
    return {
      title: 'Trattativa chiusa',
      text: 'La trattativa era già chiusa (vinta o persa): il parere non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: la trattativa è chiusa.', href: '/crm/trattative', linkLabel: 'Trattative' },
    };
  }
  if (code === 'SUBJECT_CLOSED' && taskKey === ASSESSMENT_TASK) {
    return {
      title: 'Trattativa chiusa',
      text: 'La trattativa era già chiusa (vinta o persa): la valutazione non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: la trattativa è chiusa.', href: '/crm/trattative', linkLabel: 'Trattative' },
    };
  }
  if (code === 'SUBJECT_CLOSED' && (taskKey === INITIATIVE_DOSSIER_TASK || isOpinionTask(taskKey))) {
    return {
      title: 'Iniziativa chiusa',
      text: `L’iniziativa era già conclusa, respinta o annullata: ${reportTask(taskKey).the} non serve più e nessuna chiamata è partita.`,
      fix: { text: 'Niente da fare: l’iniziativa è chiusa.', href: '/iniziative', linkLabel: 'Iniziative' },
    };
  }
  if (code === 'SUBJECT_MISSING' && (taskKey === INITIATIVE_DOSSIER_TASK || isOpinionTask(taskKey))) {
    return {
      title: 'Iniziativa non più leggibile',
      text: 'L’iniziativa non si leggeva più in questa azienda: nessuna chiamata è partita.',
      fix: { text: 'Controlla le iniziative.', href: '/iniziative', linkLabel: 'Iniziative' },
    };
  }
  if (code === 'SUBJECT_CLOSED' && isAgentTaskUpdateTaskKey(taskKey)) {
    return {
      title: 'Compito chiuso',
      text: 'Il compito era già fatto, rifiutato o annullato: l’aggiornamento non serve più e nessuna chiamata è partita.',
      fix: { text: 'Niente da fare: il compito è chiuso.', href: '/compiti', linkLabel: 'Compiti' },
    };
  }
  if (code === 'SUBJECT_MISSING' && isAgentTaskUpdateTaskKey(taskKey)) {
    return {
      title: 'Compito non più leggibile',
      text: 'Il compito non si leggeva più in questa azienda: nessuna chiamata è partita.',
      fix: { text: 'Controlla i compiti.', href: '/compiti', linkLabel: 'Compiti' },
    };
  }
  if (
    code === 'SUBJECT_MISSING' &&
    (taskKey === OFFER_TASK || taskKey === ESTIMATE_TASK || taskKey === REVIEW_TASK || taskKey === ASSESSMENT_TASK)
  ) {
    return {
      title: 'Trattativa non più leggibile',
      text: 'La trattativa non si leggeva più in questa azienda: nessuna chiamata è partita.',
      fix: { text: 'Controlla le trattative nel CRM.', href: '/crm/trattative', linkLabel: 'Trattative' },
    };
  }
  if (Object.hasOwn(texts, code)) return texts[code as AgentReportOutcomeCode];
  return { title: `Esito ${code}`, text: `Codice senza descrizione nell'interfaccia (${code}).`, fix: { text: 'Controlla i log del worker.' } };
}

/** Esito breve per l'elenco: nel rapporto tecnico «osservazioni», nel briefing «punti da guardare». */
export function shortOutcome(report: Pick<AgentReportListItem, 'taskKey' | 'status' | 'outcomeCode' | 'reportStatus' | 'findings' | 'model'>): string {
  if (report.status === 'queued') return 'In attesa del worker';
  if (report.status === 'running') return 'Il modello sta scrivendo';
  const task = reportTask(report.taskKey);
  if (report.status === 'completed' && report.taskKey === LEAD_TASK) return 'Qualificazione da leggere';
  if (report.status === 'completed' && report.taskKey === MAIL_TASK) return 'Smistamento da leggere';
  if (report.status === 'completed' && report.taskKey === OFFER_TASK) return 'Bozza d’offerta da leggere';
  if (report.status === 'completed' && report.taskKey === ESTIMATE_TASK) return 'Stima da leggere';
  if (report.status === 'completed' && report.taskKey === REVIEW_TASK) return 'Parere da leggere';
  if (report.status === 'completed' && report.taskKey === ASSESSMENT_TASK) return 'Valutazione da leggere';
  if (report.status === 'completed' && report.taskKey === COMMENTARY_TASK) return 'Commento da leggere';
  if (report.status === 'completed' && report.taskKey === INITIATIVE_DOSSIER_TASK) return 'Dossier da leggere';
  if (report.status === 'completed' && report.taskKey === CEO_RECOMMENDATION_TASK) return 'Raccomandazione da leggere';
  if (report.status === 'completed' && isOpinionTask(report.taskKey)) return 'Parere da leggere';
  if (report.status === 'completed' && report.taskKey === WEEKLY_REVIEW_TASK) {
    const level = report.reportStatus ? REPORT_LEVEL[report.reportStatus].label : 'Rassegna da leggere';
    const risks = report.findings ? report.findings.critical + report.findings.warning + report.findings.info : 0;
    return `${level} · ${countLabel(risks, 'rischio', 'rischi')}`;
  }
  if (report.status === 'completed') {
    const level = report.reportStatus ? REPORT_LEVEL[report.reportStatus].label : 'Rapporto da leggere';
    const findings = report.findings ? report.findings.critical + report.findings.warning + report.findings.info : 0;
    return `${level} · ${countLabel(findings, task.observation[0], task.observation[1])}`;
  }
  return outcomeExplanation(report.outcomeCode, report.model?.route ?? null, report.taskKey)?.title ?? REPORT_STATUS[report.status].label;
}

// ——— Prima di partire ———

/** Luoghi ammessi in una frase: «sui nostri server o nell'Unione europea». */
const allowedPlaces = (regions: readonly ModelDataRegion[]): string => regions.map((region) => regionPlace(region)).join(' o ');

/** Perché il rapporto non partirebbe adesso, con il rimando che lo risolve; le parole sono quelle dell'agente del compito. */
export function blockerFix(
  blocker: AgentReportBlocker,
  preflight: Pick<AgentReportPreflightResponse, 'taskKey' | 'pending' | 'candidates' | 'dataClass' | 'allowedRegions'> &
    Partial<Pick<AgentReportPreflightResponse, 'margin'>>,
): ReportFix {
  const { agent } = reportTask(preflight.taskKey);
  const name = agent.name;
  // Dati che non possono andare ovunque (riservati o personali): si dice dove possono andare, e che la forzatura c'è.
  const restricted = !preflight.allowedRegions.includes('us');
  switch (blocker) {
    case 'EMERGENCY_STOP':
      return { text: 'L’arresto di emergenza è attivo: nessun modello viene chiamato.', href: '/impostazioni', linkLabel: 'Arresto di emergenza' };
    case 'AGENT_MISSING':
      return { text: `Il ${name} non è registrato in questa azienda.`, href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' };
    case 'AGENT_INACTIVE':
      return { text: `Il ${name} è disattivato.`, href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' };
    case 'TASK_UNKNOWN':
    case 'TASK_NOT_OF_AGENT':
      return { text: `Il compito del rapporto non è registrato per il ${name}: è un difetto del programma.` };
    case 'MODEL_NOT_ASSIGNED':
      return {
        text: restricted
          ? `Il ${name} non ha un modello. Questi dati sono ${dataClassText(preflight.dataClass)}: scegli una voce che li tratti ${allowedPlaces(preflight.allowedRegions)}.`
          : `Il ${name} non ha un modello.`,
        href: agent.modelHref,
        linkLabel: `Assegna un modello al ${name}`,
      };
    case 'MODEL_INACTIVE':
      return { text: `La voce assegnata al ${name} è disattivata.`, href: agent.modelHref, linkLabel: `Modello del ${name}` };
    case 'MODEL_DATA_CLASS_DENIED': {
      const denied = preflight.candidates.find((c) => c.denyCode === 'MODEL_DATA_CLASS_DENIED') ?? null;
      const where = denied ? ` (la voce assegnata li tratterebbe ${regionPlace(denied.region)})` : '';
      return {
        text:
          `Questi dati sono ${dataClassText(preflight.dataClass)} e si possono trattare solo ${allowedPlaces(preflight.allowedRegions)}${where}. ` +
          `Assegna al ${name} un modello in una di queste regioni, oppure forza la voce in Impostazioni · Modelli (solo tu, con un motivo e una seconda conferma, per 30 giorni).`,
        href: agent.modelHref,
        linkLabel: `Modello del ${name}`,
      };
    }
    case 'MODEL_REGION_UNKNOWN':
    case 'MODEL_CAPABILITY_MISSING': {
      const entry = preflight.candidates.find((c) => c.denyCode === blocker)?.entry ?? null;
      return {
        text:
          blocker === 'MODEL_CAPABILITY_MISSING'
            ? 'Il rapporto chiede risposte strutturate e la voce assegnata non le ha.'
            : 'Il sistema non sa calcolare dove la voce assegnata tratta i dati.',
        href: entry ? catalogEntryHref(entry.id) : '/impostazioni/modelli/catalogo',
        linkLabel: entry ? `Voce «${entry.label}» nel catalogo` : 'Catalogo dei modelli',
      };
    }
    case 'ROUTE_NOT_CONFIGURED':
      return { text: 'Il worker non ha le credenziali della strada della voce assegnata.', href: '/impostazioni/modelli', linkLabel: 'Collegamenti dei modelli' };
    case 'ROUTE_REAUTHORIZATION_REQUIRED':
      return { text: 'L’accesso con ChatGPT va rifatto: esegui nel tuo terminale', command: CHATGPT_REAUTHORIZE_COMMAND };
    case 'BUDGET_NOT_SET':
    case 'BUDGET_CURRENCY_UNSUPPORTED':
    case 'BUDGET_COST_UNBOUNDED':
    case 'BUDGET_CALL_EXCEEDED':
    case 'BUDGET_MONTH_EXCEEDED':
    case 'BUDGET_DAY_EXCEEDED':
    case 'BUDGET_AGENT_MONTH_EXCEEDED':
      return budgetFix(blocker);
    case 'SUBJECT_NOT_PENDING':
      return { text: 'Il candidato è già stato accettato o scartato: lo smistamento non serve più.', href: POSTA_HREF, linkLabel: 'Posta' };
    case 'SUBJECT_NOT_OPEN':
      return { text: 'Il compito è ancora una proposta: accettalo prima di chiedere un aggiornamento.', href: '/compiti', linkLabel: 'Compiti' };
    case 'SUBJECT_AGENT_MISMATCH':
      return { text: `Il compito è affidato a un altro agente, non al ${name}.`, href: '/compiti', linkLabel: 'Compiti' };
    case 'SUBJECT_CLOSED':
      if (isAgentTaskUpdateTaskKey(preflight.taskKey)) {
        return { text: 'Il compito è fatto, rifiutato o annullato: niente aggiornamenti.', href: '/compiti', linkLabel: 'Compiti' };
      }
      return preflight.taskKey === INITIATIVE_DOSSIER_TASK
        ? { text: DOSSIER_CLOSED_TEXT, href: '/iniziative', linkLabel: 'Iniziative' }
        : isOpinionTask(preflight.taskKey)
          ? { text: OPINION_CLOSED_TEXT, href: '/iniziative', linkLabel: 'Iniziative' }
        : { text: 'La trattativa è chiusa (vinta o persa): niente bozza d’offerta, stima, parere né valutazione.', href: '/crm/trattative', linkLabel: 'Trattative' };
    case 'MARGIN_NOT_AVAILABLE': {
      const margin =
        preflight.taskKey === ASSESSMENT_TASK ? assessmentMarginNotAvailableText(preflight.margin) : marginNotAvailableText(preflight.margin);
      const link = margin.links[0];
      return link ? { text: margin.text, href: link.href, linkLabel: link.label } : { text: margin.text };
    }
    case 'CATALOG_EMPTY':
      return {
        text: 'Il listino non ha voci attive nella valuta della trattativa: il CMO sceglie solo dal listino.',
        href: CATALOG_HREF,
        linkLabel: 'Aggiungi le voci al listino',
      };
    case 'CATALOG_TOO_LARGE':
      return { text: 'Il listino attivo ha più di 100 voci in questa valuta: disattiva quelle che non usi più.', href: CATALOG_HREF, linkLabel: 'Listino' };
    case 'NOTHING_TO_REVIEW':
      return {
        text: 'Nessuna iniziativa da esaminare: nessuna è autorizzata, in corso, bloccata o in revisione, e nessuna si è chiusa negli ultimi 7 giorni.',
        href: '/iniziative',
        linkLabel: 'Iniziative',
      };
    case 'NOTHING_TO_TRIAGE':
      return { text: 'Nessun candidato in attesa da smistare: sono tutti già smistati, in corso o decisi.', href: POSTA_HREF, linkLabel: 'Posta' };
    case 'REPORT_PENDING':
      return preflight.pending
        ? { text: 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.', href: reportHref(preflight.pending.id), linkLabel: 'Apri il rapporto in corso' }
        : { text: 'C’è già un rapporto in coda o in preparazione: aspetta il suo esito.' };
  }
}

export const ROUTE_STATE_TEXT: Readonly<Record<AgentReportRouteState, Label>> = {
  ready: { label: 'Configurata', tone: 'success' },
  unknown: { label: 'Non ancora nota', tone: 'neutral' },
  not_configured: { label: 'Non configurata', tone: 'danger' },
  reauthorize: { label: 'Da riautorizzare', tone: 'danger' },
};

type Entry = NonNullable<AgentReportPreflightCandidate['entry']>;

/** Quanto costa: il proprio piano, nessun costo per token o i prezzi della voce. */
export function costText(entry: Pick<Entry, 'route' | 'inputPricePerMTok' | 'outputPricePerMTok' | 'priceCurrency' | 'pricesAsOf'>): string {
  if (entry.route === 'openai_chatgpt') return 'Rientra nel tuo abbonamento ChatGPT: consuma l’uso incluso nel piano, nessun costo per token.';
  if (entry.route === 'lmstudio') return 'Gira sul Mac del worker con LM Studio: nessun costo per token.';
  const price = (value: string) => `${value.replace('.', ',')} ${entry.priceCurrency}`;
  return `Costa secondo i prezzi della voce: ${price(entry.inputPricePerMTok)} per milione di token in ingresso e ${price(entry.outputPricePerMTok)} in uscita (prezzi al ${formatDate(entry.pricesAsOf)}); la stima si vede nel rapporto.`;
}

/** Voce in una riga: nome, identificativo e strada. */
export const entryLine = (entry: Pick<Entry, 'label' | 'modelId' | 'route'>): string => `«${entry.label}» (${entry.modelId}), strada ${ROUTE_TEXT[entry.route]}`;

/** Candidato che verrebbe provato per primo, e la riserva dopo di lui (se ammessa). */
export function plannedCandidates(preflight: Pick<AgentReportPreflightResponse, 'candidates' | 'willUse'>): {
  first: AgentReportPreflightCandidate | null;
  then: AgentReportPreflightCandidate | null;
} {
  const first = preflight.candidates.find((c) => c.role === preflight.willUse) ?? null;
  const then =
    first?.role === 'primary' ? (preflight.candidates.find((c) => c.role === 'fallback' && c.status !== 'denied' && c.entry !== null) ?? null) : null;
  return { first, then };
}

/**
 * Testo della conferma: chi lo scrive, con quale strada, dove, che cosa parte, quanto costa. Per un compito con un
 * soggetto (la qualificazione di un lead) i dati si dicono in parole da quelli che partirebbero (`facts`), mai
 * l'indirizzo intero né il telefono; il costo massimo, se l'API lo calcola, si ripete.
 */
export function requestConfirmMessage(
  preflight: Pick<AgentReportPreflightResponse, 'taskKey' | 'candidates' | 'willUse' | 'dataGroups'> &
    Partial<Pick<AgentReportPreflightResponse, 'facts' | 'budget'>>,
): string {
  const { first, then } = plannedCandidates(preflight);
  const task = reportTask(preflight.taskKey);
  const groups = dataGroupsText(preflight.taskKey, preflight.dataGroups);
  const parts: string[] = [];
  if (first?.entry) {
    parts.push(`Lo scriverà ${entryLine(first.entry)}.`);
    parts.push(`Il modello tratta i dati ${regionPlace(first.region)}${first.status === 'forced' ? ', ammesso solo da una forzatura' : ''}.`);
    if (then?.entry) parts.push(`Se non risponde o rifiuta, ci prova la riserva ${entryLine(then.entry)}, ${regionPlace(then.region)}.`);
  }
  if (preflight.taskKey === LEAD_TASK) parts.push(leadFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === MAIL_TASK) parts.push(mailFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === OFFER_TASK) parts.push(offerFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === ESTIMATE_TASK) parts.push(estimateFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === REVIEW_TASK) parts.push(reviewFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === ASSESSMENT_TASK) parts.push(assessmentFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === COMMENTARY_TASK) parts.push(commentaryFactsSentence(preflight.facts ?? null));
  else if (preflight.taskKey === INITIATIVE_DOSSIER_TASK) parts.push(dossierFactsSentence(preflight.facts ?? null));
  else if (isOpinionTask(preflight.taskKey)) parts.push(opinionFactsSentence(preflight.taskKey, preflight.facts ?? null));
  else parts.push(`Verranno inviati: ${groups}. Sono ${task.scopeNote}.`);
  if (first?.entry) parts.push(costText(first.entry));
  if (preflight.budget?.maxCostEur) parts.push(`Costo massimo: ${eurText(preflight.budget.maxCostEur)} (prenotato sul tetto di spesa).`);
  parts.push(`Il sistema non riprova da solo e non usa ${task.the} per decidere nulla.`);
  return parts.join(' ');
}

/**
 * Candidato da mostrare nel riepilogo: quello che verrebbe provato per primo o, se nessuno è ammesso, il primo assegnato
 * (anche se negato), così dove tratterebbe i dati e la strada non restano muti. Null solo senza candidati.
 */
export function shownCandidate(preflight: Pick<AgentReportPreflightResponse, 'candidates' | 'willUse'>): AgentReportPreflightCandidate | null {
  return plannedCandidates(preflight).first ?? preflight.candidates[0] ?? null;
}

/** «Dove tratta i dati» del riepilogo: la regione del candidato mostrato e, se negato, il perché in breve; «—» senza candidati. */
export function preflightPlaceText(preflight: Pick<AgentReportPreflightResponse, 'candidates' | 'willUse'>): string {
  const candidate = shownCandidate(preflight);
  if (!candidate) return '—';
  const place = regionPlace(candidate.region);
  if (candidate.status !== 'denied') return place;
  if (candidate.denyCode === 'MODEL_DATA_CLASS_DENIED') return `${place} (non ammessa per questi dati)`;
  return `${place} (voce non utilizzabile ora)`;
}

/** Riga della voce per il riepilogo prima di partire. */
export const candidateLine = (candidate: AgentReportPreflightCandidate): string =>
  candidate.entry
    ? `${candidate.entry.label} · ${candidate.region ? REGION_TEXT[candidate.region] : 'regione non calcolabile'} · ${ROLE_TEXT[candidate.role]}`
    : `Voce non più leggibile · ${ROLE_TEXT[candidate.role]}`;

// ——— Home ———

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Riga di «Da guardare»: solo se l'ultimo rapporto completato dice «da guardare» o «critico» e non ha più di 7 giorni
 * (dalla fine). Altrimenti null.
 */
export function reportWatch(
  latest: Pick<AgentReportListItem, 'id' | 'status' | 'reportStatus' | 'finishedAt' | 'findings'> | null | undefined,
  now: Date,
): { title: string; detail: string; href: string; tone: 'warning' | 'danger'; meta: string } | null {
  if (!latest || latest.status !== 'completed' || latest.finishedAt === null) return null;
  if (latest.reportStatus !== 'attention' && latest.reportStatus !== 'critical') return null;
  const age = now.getTime() - Date.parse(latest.finishedAt);
  if (!(age >= 0 && age <= WEEK_MS)) return null;
  const findings = latest.findings ? latest.findings.critical + latest.findings.warning : 0;
  return {
    title: 'Rapporto tecnico del CTO',
    detail: `${REPORT_LEVEL[latest.reportStatus].label}: ${countLabel(findings, 'osservazione', 'osservazioni')} da attenzione in su`,
    href: reportHref(latest.id),
    tone: latest.reportStatus === 'critical' ? 'danger' : 'warning',
    meta: `Scritto il ${formatDateTime(latest.finishedAt)} · da verificare`,
  };
}

// ——— Dati inviati al modello ———

export const DATA_GROUP_TEXT: Readonly<Record<SystemReportDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  generatedAt: 'Letti il',
  today: 'Giorno (fuso di Roma)',
  emergencyStop: 'Arresto di emergenza',
  connections: 'Collegamenti',
  ledger: 'Registro delle azioni',
  approvals: 'Consensi',
  notifications: 'Notifiche Telegram',
  modelCalls: 'Chiamate ai modelli',
  modelOverrides: 'Forzature dei modelli',
  deadlines: 'Scadenze',
  runWarningsLast7Days: 'Avvisi delle esecuzioni (ultimi 7 giorni)',
};

const runConnection = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.configured`]: 'Configurato',
  [`${prefix}.active`]: 'Esecuzione in coda o in corso',
  [`${prefix}.lastRun`]: 'Ultima esecuzione',
  [`${prefix}.lastRun.status`]: 'Stato',
  [`${prefix}.lastRun.outcomeCode`]: 'Codice d’esito',
  [`${prefix}.lastRun.ruleCode`]: 'Regola del Governor',
  [`${prefix}.lastRun.requestedAt`]: 'Chiesta il',
  [`${prefix}.lastRun.finishedAt`]: 'Finita il',
  [`${prefix}.failedLast7Days`]: 'Non riuscite negli ultimi 7 giorni',
});

const codeCounts = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}[].code`]: 'Codice',
  [`${prefix}[].count`]: 'Quante',
});

/**
 * Etichetta di ogni campo dei dati inviati, per percorso (`gruppo.campo`, `[]` per gli elementi di un elenco). Una
 * prova confronta l'elenco con lo schema dei contratti: un campo nuovo senza etichetta la fa fallire.
 */
export const FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...DATA_GROUP_TEXT,
  'emergencyStop.active': 'Attivo',
  'emergencyStop.since': 'Attivo dal',
  ...runConnection('connections.fattureInCloud', 'Fatture in Cloud'),
  ...runConnection('connections.mailLeads', 'Posta: lead'),
  ...runConnection('connections.mailF24', 'Posta: F24'),
  ...runConnection('connections.calendar', 'Calendario'),
  'connections.mailSend': 'Invio di email',
  'connections.mailSend.configured': 'Configurato',
  'connections.mailSend.lastAction': 'Ultimo invio',
  'connections.mailSend.lastAction.status': 'Stato nel registro',
  'connections.mailSend.lastAction.errorCode': 'Codice d’errore',
  'connections.mailSend.lastAction.createdAt': 'Creato il',
  'connections.mailSend.failedLast7Days': 'Non riusciti negli ultimi 7 giorni',
  'connections.mailSend.uncertain': 'Con esito incerto',
  'connections.telegram': 'Telegram',
  'connections.telegram.configured': 'Configurato',
  'connections.telegram.linkConfigured': 'Indirizzo pubblico configurato',
  'connections.telegram.activeSince': 'Attivo dal',
  'connections.telegram.reconfigureRequired': 'Da riconfigurare',
  'connections.telegram.reconfigureCode': 'Motivo della riconfigurazione',
  'connections.telegram.lastSentAt': 'Ultimo invio riuscito',
  'connections.telegram.lastMessage': 'Ultimo messaggio',
  'connections.telegram.lastMessage.status': 'Stato',
  'connections.telegram.lastMessage.errorCode': 'Codice d’errore',
  'connections.telegram.lastMessage.createdAt': 'Creato il',
  'connections.telegram.failedLast7Days': 'Non riusciti negli ultimi 7 giorni',
  'connections.models': 'Strade dei modelli',
  'connections.models[].route': 'Strada',
  'connections.models[].declared': 'Dichiarata dal worker',
  'connections.models[].configured': 'Configurata',
  'connections.models[].endpoints': 'Endpoint configurati',
  'connections.models[].reauthorizationRequired': 'Da riautorizzare',
  'connections.models[].declaredAt': 'Dichiarata il',
  'connections.models[].lastCall': 'Ultima chiamata',
  'connections.models[].lastCall.status': 'Esito',
  'connections.models[].lastCall.code': 'Codice',
  'connections.models[].lastCall.startedAt': 'Partita il',
  'connections.models[].callsLast7Days': 'Chiamate negli ultimi 7 giorni',
  'connections.models[].failedLast7Days': 'Non riuscite negli ultimi 7 giorni',
  'ledger.pending': 'Prenotate',
  'ledger.executing': 'In esecuzione',
  'ledger.uncertain': 'Con esito incerto',
  'ledger.reconciling': 'In riconciliazione',
  'ledger.uncertainOver24h': 'Incerte da oltre 24 ore',
  ...codeCounts('ledger.failedLast7Days', 'Non riuscite negli ultimi 7 giorni, per codice'),
  'approvals.pending': 'In attesa della tua decisione',
  'approvals.oldestPendingSince': 'La più vecchia in attesa dal',
  'approvals.queued': 'In coda per il tetto giornaliero',
  'approvals.oldestQueuedHours': 'Ore dalla più vecchia in coda',
  'approvals.lastQueuedExpectedDay': 'Giorno previsto per l’ultima in coda',
  'approvals.approvedUsable': 'Approvate e non ancora usate',
  'approvals.approvedExpiringWithin24h': 'Approvate che scadono entro 24 ore',
  'notifications.waiting': 'Avvisi in attesa di partire',
  ...codeCounts('notifications.blocked', 'Avvisi fermi, per codice'),
  'notifications.uncertain': 'Con esito incerto',
  'notifications.failedLast7Days': 'Non riusciti negli ultimi 7 giorni',
  'notifications.reconfigureRequired': 'Bot da riconfigurare',
  'modelCalls.last7Days': 'Ultimi 7 giorni, per esito e codice',
  'modelCalls.last7Days[].status': 'Esito',
  'modelCalls.last7Days[].code': 'Codice',
  'modelCalls.last7Days[].count': 'Quante',
  'modelOverrides.active': 'Attive',
  'modelOverrides.expired': 'Scadute',
  'deadlines.open': 'Aperte',
  'deadlines.overdue': 'Scadute',
  'deadlines.dueToday': 'In scadenza oggi',
  'deadlines.dueNext7Days': 'Nei prossimi 7 giorni',
  ...codeCounts('runWarningsLast7Days.fattureInCloud', 'Fatture in Cloud'),
  ...codeCounts('runWarningsLast7Days.mail', 'Posta'),
  ...codeCounts('runWarningsLast7Days.calendar', 'Calendario'),
};

/**
 * Compiti i cui dati distinguono, dalla versione 2, le richieste presentate da quelle in coda: briefing, rapporto della
 * sera e rapporto tecnico dalla puntata 68, proposte di compito del CEO dalla puntata 73.
 */
export const QUEUE_AWARE_TASKS: readonly string[] = [SYSTEM_REPORT_TASK, BRIEFING_TASK, EVENING_TASK, PLANNING_TASK];

/** Nota sui dati della versione 1: allora «in attesa della tua decisione» contava anche le richieste in coda. */
export const QUEUE_NOT_DISTINGUISHED_NOTE =
  'Allora le richieste in coda non erano distinte: «In attesa della tua decisione» contava anche quelle in coda per il ' +
  'tetto giornaliero, non ancora presentate.';

/**
 * Nota sui dati della versione 1 delle proposte di compito: la coda non arrivava al CEO; fino al 2/12/2026 (puntata 68)
 * «in attesa della tua decisione» contava anche le richieste in coda, dopo solo le presentate.
 */
export const PLANNING_QUEUE_NOT_DISTINGUISHED_NOTE =
  'Allora le richieste in coda non erano distinte: i dati non dicevano quante erano in coda per il tetto giornaliero, e ' +
  'fino al 2/12/2026 «In attesa della tua decisione» contava anche quelle.';

/**
 * Nota da mostrare accanto ai dati inviati di un rapporto: solo per briefing, rapporto della sera, rapporto tecnico e
 * proposte di compito salvati con la versione 1 dei dati; null altrimenti (versione 2, altri compiti, forma sconosciuta).
 */
export function queueNoteFor(taskKey: string, input: Record<string, unknown> | null | undefined): string | null {
  if (!QUEUE_AWARE_TASKS.includes(taskKey) || input === null || input === undefined) return null;
  if (input['schemaVersion'] !== 1) return null;
  return taskKey === PLANNING_TASK ? PLANNING_QUEUE_NOT_DISTINGUISHED_NOTE : QUEUE_NOT_DISTINGUISHED_NOTE;
}

/** Etichetta di un percorso; un campo senza etichetta (forma più nuova dell'interfaccia) si mostra col suo nome. */
export const factFieldText = (path: string, taskKey: string = SYSTEM_REPORT_TASK): string =>
  reportTask(taskKey).fieldText[path] ?? path.split('.').at(-1) ?? path;

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valore di un campo come arriva, leggibile: sì/no, «nessuno» per null, numeri all'italiana, date e istanti in formato
 * italiano (fuso dell'interfaccia); codici e ogni altro testo così come sono.
 */
export function factValueText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Sì' : 'No';
  if (typeof value === 'number') return new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);
  if (typeof value === 'string') {
    if (ISO_INSTANT.test(value)) return formatDateTime(value);
    if (ISO_DATE.test(value)) return formatDate(value);
    return value;
  }
  return JSON.stringify(value);
}

/** Nodo della vista campo per campo dei dati inviati. */
export type FactNode =
  | { kind: 'value'; path: string; label: string; text: string }
  | { kind: 'group'; path: string; label: string; children: FactNode[] }
  | { kind: 'list'; path: string; label: string; items: FactNode[][]; empty: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Albero dei dati inviati con le etichette del compito, nell'ordine dei gruppi dello schema (poi gli altri campi). Il
 * compito può dire in parole alcuni valori (somme in euro, tipi, fasce, segnali); gli altri restano come sono.
 */
export function factTree(value: Record<string, unknown>, taskKey: string = SYSTEM_REPORT_TASK): FactNode[] {
  const task = reportTask(taskKey);
  const order = Object.keys(task.groupText);
  const keys = [...order.filter((key) => key in value), ...Object.keys(value).filter((key) => !order.includes(key))];
  return keys.map((key) => factNode(task, key, value[key]));
}

function factNode(task: ReportTaskText, path: string, value: unknown): FactNode {
  const label = task.fieldText[path] ?? path.split('.').at(-1) ?? path;
  const own = task.valueText?.(path, value) ?? null;
  if (own !== null) return { kind: 'value', path, label, text: own };
  if (isRecord(value)) return { kind: 'group', path, label, children: Object.keys(value).map((key) => factNode(task, `${path}.${key}`, value[key])) };
  if (Array.isArray(value)) {
    if (value.every((item) => !isRecord(item) && !Array.isArray(item))) {
      return { kind: 'value', path, label, text: value.length === 0 ? 'nessuno' : value.map(factValueText).join(', ') };
    }
    return {
      kind: 'list',
      path,
      label,
      empty: value.length === 0,
      items: value.map((item) => (isRecord(item) ? Object.keys(item).map((key) => factNode(task, `${path}[].${key}`, item[key])) : [factNode(task, `${path}[]`, item)])),
    };
  }
  return { kind: 'value', path, label, text: factValueText(value) };
}

// ——— Briefing del mattino del CEO ———

/** Aree del briefing in parole. */
export const BRIEFING_AREA_TEXT: Readonly<Record<BriefingArea, string>> = {
  deadlines: 'Scadenze',
  receivables: 'Crediti',
  payables: 'Debiti',
  cash: 'Cassa attesa',
  tax: 'F24 e imposte',
  sales: 'Vendite',
  mail: 'Posta',
  commissions: 'Provvigioni',
  approvals: 'Consensi',
  actions: 'Azioni da chiarire',
  connections: 'Collegamenti',
  other: 'Altro',
};

export const BRIEFING_DATA_GROUP_TEXT: Readonly<Record<BriefingDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  generatedAt: 'Letti il',
  today: 'Giorno (fuso di Roma)',
  currency: 'Valuta delle somme',
  emergencyStop: 'Arresto di emergenza',
  deadlines: 'Scadenze aperte',
  receivables: 'Crediti (fatture emesse)',
  payables: 'Debiti (fatture ricevute)',
  cashOutlook: 'Cassa attesa (non è un saldo di banca)',
  signals: 'Segnali del cruscotto',
  sales: 'Vendite',
  mail: 'Posta',
  taxPayments: 'Bozze di F24',
  commissions: 'Provvigioni',
  approvals: 'Consensi',
  actions: 'Azioni con esito incerto',
  outboundEmails: 'Email in uscita',
  connections: 'Collegamenti',
};

const deadlineWindow = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.total`]: 'Quante',
  [`${prefix}.byKind`]: 'Per tipo',
  [`${prefix}.byKind[].kind`]: 'Tipo',
  [`${prefix}.byKind[].count`]: 'Quante',
  [`${prefix}.byKind[].amount`]: 'Somma in euro',
  [`${prefix}.byKind[].withAmount`]: 'Con un importo in euro',
  [`${prefix}.byKind[].otherCurrency`]: 'In un’altra valuta (solo contate)',
});

const aging = (prefix: string): Record<string, string> => ({
  [`${prefix}.open`]: 'Da pagare in tutto',
  [`${prefix}.openInstallments`]: 'Rate da pagare',
  [`${prefix}.overdue`]: 'Scaduto',
  [`${prefix}.overdueInstallments`]: 'Rate scadute',
  [`${prefix}.overdueBuckets`]: 'Scaduto per fascia',
  [`${prefix}.overdueBuckets[].code`]: 'Fascia',
  [`${prefix}.overdueBuckets[].amount`]: 'Somma',
  [`${prefix}.overdueBuckets[].installments`]: 'Rate',
  [`${prefix}.dueNext7Days`]: 'In scadenza nei prossimi 7 giorni',
  [`${prefix}.dueNext7Days.amount`]: 'Somma',
  [`${prefix}.dueNext7Days.installments`]: 'Rate',
  [`${prefix}.dueNext30Days`]: 'In scadenza nei prossimi 30 giorni',
  [`${prefix}.dueNext30Days.amount`]: 'Somma',
  [`${prefix}.dueNext30Days.installments`]: 'Rate',
  [`${prefix}.undatedInstallments`]: 'Rate senza scadenza',
  [`${prefix}.otherCurrencyInstallments`]: 'Rate in un’altra valuta (solo contate)',
  [`${prefix}.paymentsNotRecorded`]: 'Pagamenti non registrati (numeri non affidabili)',
});

const briefingRun = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.active`]: 'Esecuzione in coda o in corso',
  [`${prefix}.lastRun`]: 'Ultima esecuzione',
  [`${prefix}.lastRun.status`]: 'Stato',
  [`${prefix}.lastRun.outcomeCode`]: 'Codice d’esito',
  [`${prefix}.lastRun.hoursSinceRequested`]: 'Ore dalla richiesta',
  [`${prefix}.lastRun.hoursSinceFinished`]: 'Ore dalla fine',
});

/** Etichetta di ogni campo dei dati del briefing, per percorso; una prova la confronta con lo schema dei contratti. */
export const BRIEFING_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...BRIEFING_DATA_GROUP_TEXT,
  'emergencyStop.active': 'Attivo',
  'emergencyStop.since': 'Attivo dal',
  ...deadlineWindow('deadlines.overdue', 'Scadute'),
  ...deadlineWindow('deadlines.dueToday', 'In scadenza oggi'),
  ...deadlineWindow('deadlines.next7Days', 'Nei prossimi 7 giorni'),
  ...aging('receivables'),
  ...aging('payables'),
  'cashOutlook.windows': 'Finestre da oggi',
  'cashOutlook.windows[].days': 'Giorni',
  'cashOutlook.windows[].inflows': 'Entrate attese',
  'cashOutlook.windows[].outflows': 'Uscite attese',
  'cashOutlook.windows[].balance': 'Saldo atteso',
  'cashOutlook.alreadyOverdue': 'Già scaduto',
  'cashOutlook.alreadyOverdue.receivables': 'Da incassare',
  'cashOutlook.alreadyOverdue.payables': 'Da pagare ai fornitori',
  'cashOutlook.alreadyOverdue.taxPayments': 'F24',
  'cashOutlook.alreadyOverdue.taxPaymentCount': 'F24 scaduti',
  'cashOutlook.taxPaymentsToComplete': 'F24 da completare',
  'cashOutlook.commissionsPayable': 'Provvigioni da pagare',
  'signals.active': 'Scattati',
  'signals.active[].code': 'Segnale',
  'signals.active[].severity': 'Gravità',
  'signals.active[].trigger': 'Condizione',
  'signals.active[].measured': 'Misurato',
  'signals.active[].threshold': 'Soglia',
  'signals.notEvaluated': 'Non valutati',
  'signals.notEvaluated[].code': 'Segnale',
  'signals.notEvaluated[].reason': 'Motivo',
  'sales.leads': 'Lead',
  'sales.leads.new': 'Nuovi',
  'sales.leads.qualifying': 'In qualifica',
  'sales.leads.qualified': 'Qualificati',
  'sales.leads.discarded': 'Scartati',
  'sales.leads.converted': 'Convertiti',
  'sales.leads.createdLast7Days': 'Arrivati negli ultimi 7 giorni',
  'sales.opportunities': 'Trattative',
  'sales.opportunities.open': 'Aperte',
  'sales.opportunities.openValue': 'Valore stimato delle aperte',
  'sales.opportunities.openWithoutValue': 'Aperte senza valore',
  'sales.opportunities.openOtherCurrency': 'Aperte in un’altra valuta',
  'sales.opportunities.closingWithin30Days': 'Chiusura prevista entro 30 giorni',
  'sales.opportunities.closingWithin30Days.count': 'Quante',
  'sales.opportunities.closingWithin30Days.value': 'Valore in euro',
  'sales.opportunities.expectedCloseOverdue': 'Chiusura prevista già passata',
  'mail.candidatesPending': 'Lead dalla posta da guardare',
  'taxPayments.draftsToConfirm': 'Bozze da confermare',
  'taxPayments.draftsToComplete': 'Bozze da compilare',
  'commissions.toPayNow': 'Da pagare adesso',
  'commissions.payableRows': 'Righe liquidabili',
  'commissions.agentsToPay': 'Agenti da pagare',
  'commissions.toRecover': 'Da restituire',
  'commissions.openReviews': 'Esami aperti',
  'approvals.pending': 'In attesa della tua decisione',
  'approvals.oldestPendingHours': 'Ore dalla più vecchia in attesa',
  'approvals.queued': 'In coda per il tetto giornaliero',
  'approvals.oldestQueuedHours': 'Ore dalla più vecchia in coda',
  'approvals.lastQueuedExpectedDay': 'Giorno previsto per l’ultima in coda',
  'approvals.approvedExpiringWithin24h': 'Approvate che scadono entro 24 ore',
  'actions.uncertain': 'Con esito incerto',
  'actions.uncertainOver24h': 'Incerte da oltre 24 ore',
  'outboundEmails.uncertain': 'Con esito incerto',
  'outboundEmails.approvedNotSent': 'Approvate ma non partite',
  ...briefingRun('connections.fattureInCloud', 'Fatture in Cloud'),
  ...briefingRun('connections.mailLeads', 'Posta: lead'),
  ...briefingRun('connections.mailF24', 'Posta: F24'),
  ...briefingRun('connections.calendar', 'Calendario'),
};

/** Campi dei dati delle proposte di compito del CEO: i numeri del briefing con le parole del briefing, poi i compiti. */
export const PLANNING_FIELD_TEXT: Readonly<Record<string, string>> = planningFieldText(BRIEFING_FACT_FIELD_TEXT);

const BUCKET_TEXT: Readonly<Record<string, string>> = {
  days_1_30: 'da 1 a 30 giorni',
  days_31_60: 'da 31 a 60 giorni',
  days_61_90: 'da 61 a 90 giorni',
  days_over_90: 'oltre 90 giorni',
};

const EURO_STRING = /^-?\d{1,13}\.\d{2}$/;

/** Codice con la sua parola accanto, se l'interfaccia la conosce: «Incasso fattura (invoice_collection)». */
const withCode = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? `${words[code]} (${code})` : code);

/**
 * Valori del briefing in parole: somme in euro nel formato italiano (come arrivano, mai ricalcolate), misure dei segnali
 * nella loro unità, tipi di scadenza, fasce, segnali e motivi con la parola accanto al codice. Null ⇒ come gli altri.
 */
export function briefingValueText(path: string, value: unknown): string | null {
  if (isRecord(value) && typeof value.unit === 'string' && 'value' in value) {
    try {
      return measureText(value as unknown as FinanceMeasure);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'string') return null;
  if (path.endsWith('.byKind[].kind')) return value === 'OTHER' ? 'Altro tipo (OTHER)' : withCode(DEADLINE_KIND, value);
  if (path.endsWith('.overdueBuckets[].code')) return withCode(BUCKET_TEXT, value);
  if (path === 'signals.active[].code' || path === 'signals.notEvaluated[].code') return withCode(SIGNAL_TITLE, value);
  if (path === 'signals.notEvaluated[].reason') return withCode(REASON_SHORT, value);
  if (path === 'signals.active[].severity') return value === 'warning' ? 'Allarme' : value === 'attention' ? 'Attenzione' : value;
  if (EURO_STRING.test(value)) return formatEuro(value);
  return null;
}

// ——— Compiti ———

/** Parole di un compito di rapporto: titolo, agente, richiesta, conferma, dati inviati. */
export interface ReportTaskText {
  taskKey: string;
  title: string;
  agent: ReportAgentText;
  /** Che cosa fa, in due righe, sopra la richiesta. */
  intro: string;
  requestLabel: string;
  confirmTitle: string;
  confirmLabel: string;
  /** Messaggio dopo l'accodamento. */
  queued: string;
  /** «il briefing», «il rapporto». */
  the: string;
  /** Voci del rapporto per gravità: singolare e plurale. */
  observation: readonly [string, string];
  observationsTitle: string;
  scopeNote: string;
  groupText: Readonly<Record<string, string>>;
  fieldText: Readonly<Record<string, string>>;
  valueText?: (path: string, value: unknown) => string | null;
}

/** Parole dell'aggiornamento su un compito: stessa forma per i cinque agenti. */
function taskUpdateText(taskKey: AgentTaskUpdateTaskKey, agent: ReportAgentText): ReportTaskText {
  return {
    taskKey,
    title: `Aggiornamento del ${agent.name} su un compito`,
    agent,
    intro:
      `Il ${agent.name} riceve UN compito che gli hai affidato (testi ripuliti, spesa del compito, ultime note e aggiornamenti) e ` +
      'racconta a che punto è, il prossimo passo, le domande e gli ostacoli, con uno stato suggerito che nessuno applica. È in ' +
      'autonomia A: non cambia il compito. Lo chiedi dalla scheda del compito, o parte dal battito se l’hai acceso.',
    requestLabel: 'Chiedi un aggiornamento adesso',
    confirmTitle: `Chiedere un aggiornamento al ${agent.name}?`,
    confirmLabel: 'Chiedi l’aggiornamento',
    queued: `Aggiornamento in coda: lo scrive il worker, chiamando il modello del ${agent.name}. La scheda si aggiorna da sé; se il worker non è avviato, resta in coda.`,
    the: 'l’aggiornamento',
    observation: ['domanda', 'domande'],
    observationsTitle: 'Domande',
    scopeNote: TASK_UPDATE_DATA_SCOPE_NOTE,
    groupText: TASK_UPDATE_DATA_GROUP_TEXT,
    fieldText: TASK_UPDATE_FACT_FIELD_TEXT,
    valueText: taskUpdateValueText,
  };
}

/** Parole di un parere sull'iniziativa (o della raccomandazione del CEO): stessa forma per i quattro compiti. */
function opinionTaskText(taskKey: InitiativeOpinionTaskKey, agent: ReportAgentText, title: string, intro: string): ReportTaskText {
  const ceo = taskKey === CEO_RECOMMENDATION_TASK;
  return {
    taskKey,
    title,
    agent,
    intro,
    requestLabel: ceo ? 'Chiedi la raccomandazione al CEO' : `Chiedi un parere al ${agent.name}`,
    confirmTitle: ceo ? 'Chiedere la raccomandazione al CEO?' : `Chiedere un parere al ${agent.name}?`,
    confirmLabel: ceo ? 'Chiedi la raccomandazione' : 'Chiedi il parere',
    queued: `${ceo ? 'Raccomandazione' : 'Parere'} in coda: lo scrive il worker, chiamando il modello del ${agent.name}. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.`,
    the: ceo ? 'la raccomandazione' : 'il parere',
    observation: ['motivo', 'motivi'],
    observationsTitle: 'Motivi',
    scopeNote: OPINION_DATA_SCOPE_NOTE[taskKey],
    groupText: OPINION_DATA_GROUP_TEXT,
    fieldText: OPINION_FACT_FIELD_TEXT,
    valueText: opinionValueText,
  };
}

export const REPORT_TASKS: Readonly<Record<AgentReportTaskKey, ReportTaskText>> = {
  'ceo.briefing': {
    taskKey: BRIEFING_TASK,
    title: 'Briefing del mattino del CEO',
    agent: CEO_TEXT,
    intro:
      'Il CEO riceve un riassunto della giornata (scadenze, crediti e debiti, cassa attesa, segnali del cruscotto, vendite, posta, ' +
      'F24, provvigioni, consensi, azioni da chiarire, collegamenti) fatto di conteggi, codici, date, ore e somme in euro, e scrive ' +
      'priorità, punti da guardare e suggerimenti. È in autonomia A, osservatore: suggerisce e non decide. Lo chiedi tu, quando vuoi, oppure parte da solo se accendi la pianificazione.',
    requestLabel: 'Chiedi il briefing',
    confirmTitle: 'Chiedere il briefing del mattino al CEO?',
    confirmLabel: 'Chiedi il briefing',
    queued: 'Briefing in coda: lo scrive il worker, chiamando il modello del CEO. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il briefing',
    observation: ['punto da guardare', 'punti da guardare'],
    observationsTitle: 'Punti da guardare',
    scopeNote: BRIEFING_DATA_SCOPE_NOTE,
    groupText: BRIEFING_DATA_GROUP_TEXT,
    fieldText: BRIEFING_FACT_FIELD_TEXT,
    valueText: briefingValueText,
  },
  'ceo.evening_report': {
    taskKey: EVENING_TASK,
    title: 'Rapporto della sera del CEO',
    agent: CEO_TEXT,
    intro:
      'Il CEO riceve la giornata di oggi (scadenze chiuse, scadute e di domani, consensi, email in uscita, azioni esterne, collegamenti, ' +
      'lead e trattative chiuse, rapporti degli agenti, spesa dei modelli) fatta di conteggi, codici, date e ore, e scrive che cosa è ' +
      'successo, che cosa resta aperto e che cosa guardare domani. È in autonomia A, osservatore: racconta e suggerisce, non decide. Lo ' +
      'chiedi tu, quando vuoi, oppure parte da solo se accendi la pianificazione (proposta alle 19:00 dal lunedì al venerdì).',
    requestLabel: 'Chiedi il rapporto della sera',
    confirmTitle: 'Chiedere il rapporto della sera al CEO?',
    confirmLabel: 'Chiedi il rapporto',
    queued: 'Rapporto della sera in coda: lo scrive il worker, chiamando il modello del CEO. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il rapporto della sera',
    observation: ['punto aperto', 'punti aperti'],
    observationsTitle: 'Che cosa resta aperto',
    scopeNote: EVENING_DATA_SCOPE_NOTE,
    groupText: EVENING_DATA_GROUP_TEXT,
    fieldText: EVENING_FACT_FIELD_TEXT,
    valueText: eveningValueText,
  },
  'ceo.task_planning': {
    taskKey: PLANNING_TASK,
    title: 'Proposte di compito del CEO',
    agent: CEO_TEXT,
    intro:
      'Il CEO riceve i numeri del briefing, i compiti come conteggi per agente e stato con i titoli ripuliti e le iniziative, le ' +
      'trattative e i lead che si possono collegare (solo un riferimento e un titolo ripulito), e propone fino a tre compiti per gli ' +
      'agenti. Il codice li crea come «proposti», nei limiti del tetto del giorno; li accetti o li rifiuti tu da Compiti. Solo se gli ' +
      'hai concesso una delega, quelli che rientrano nei suoi limiti si aprono da soli. Le chiedi tu, quando vuoi, oppure partono da sole se accendi la pianificazione (proposta ' +
      'alle 08:00 dal lunedì al venerdì).',
    requestLabel: 'Chiedi proposte al CEO',
    confirmTitle: 'Chiedere proposte di compito al CEO?',
    confirmLabel: 'Chiedi le proposte',
    queued: 'Proposte in coda: le scrive il worker, chiamando il modello del CEO. I compiti proposti compaiono in Compiti; se il worker non è avviato, resta in coda.',
    the: 'le proposte',
    observation: ['proposta', 'proposte'],
    observationsTitle: 'Proposte',
    scopeNote: PLANNING_DATA_SCOPE_NOTE,
    groupText: PLANNING_DATA_GROUP_TEXT,
    fieldText: PLANNING_FIELD_TEXT,
    valueText: (path, value) => planningValueText(path, value) ?? (path.startsWith('company.') ? briefingValueText(path.slice('company.'.length), value) : null),
  },
  'rnd.weekly_review': {
    taskKey: WEEKLY_REVIEW_TASK,
    title: 'Rassegna settimanale della ricerca',
    agent: RND_TEXT,
    intro:
      'L’agente R&D riceve le iniziative aperte e quelle chiuse negli ultimi 7 giorni (obiettivo, regola di arresto, scadenza, speso ' +
      'e costo massimo dal diario, voci del diario della settimana) e scrive per ognuna che cosa è successo, che cosa si è accertato, ' +
      'quali ipotesi restano aperte e quali rischi vede, con domande e suggerimenti. È in autonomia A: osserva e suggerisce, non ' +
      'autorizza, non ferma e non chiude nulla. La chiedi tu, quando vuoi, oppure parte da sola se accendi la pianificazione (proposta ' +
      'il lunedì alle 09:00).',
    requestLabel: 'Chiedi la rassegna',
    confirmTitle: 'Chiedere la rassegna settimanale della ricerca?',
    confirmLabel: 'Chiedi la rassegna',
    queued: 'Rassegna in coda: la scrive il worker, chiamando il modello dell’agente R&D. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'la rassegna',
    observation: ['rischio', 'rischi'],
    observationsTitle: 'Rischi',
    scopeNote: WEEKLY_DATA_SCOPE_NOTE,
    groupText: WEEKLY_DATA_GROUP_TEXT,
    fieldText: WEEKLY_FACT_FIELD_TEXT,
    valueText: weeklyValueText,
  },
  'rnd.initiative_dossier': {
    taskKey: INITIATIVE_DOSSIER_TASK,
    title: 'Dossier dell’iniziativa',
    agent: RND_TEXT,
    intro:
      'L’agente R&D riceve UNA iniziativa con le evidenze, i rischi e le alternative che hai scritto, gli ultimi risultati e note del ' +
      'diario e i totali delle spese, e scrive il dossier: fatti con la fonte, inferenze, ipotesi con il modo di provarle, limiti e da ' +
      'tre a cinque alternative, una delle quali è non procedere. È in autonomia A: prepara il materiale, non decide e non tocca ' +
      'l’iniziativa. Lo chiedi dalla scheda dell’iniziativa; non si pianifica.',
    requestLabel: 'Chiedi un dossier all’R&D',
    confirmTitle: 'Chiedere un dossier all’agente R&D?',
    confirmLabel: 'Chiedi il dossier',
    queued: 'Dossier in coda: lo scrive il worker, chiamando il modello dell’agente R&D. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il dossier',
    observation: ['alternativa', 'alternative'],
    observationsTitle: 'Alternative',
    scopeNote: DOSSIER_DATA_SCOPE_NOTE,
    groupText: DOSSIER_DATA_GROUP_TEXT,
    fieldText: DOSSIER_FACT_FIELD_TEXT,
    valueText: dossierValueText,
  },
  'cmo.initiative_review': opinionTaskText(CMO_REVIEW_TASK, CMO_TEXT, 'Parere del CMO sull’iniziativa',
    'Il CMO riceve UNA iniziativa (con le evidenze, il diario e l’ultimo dossier dell’R&D con i controlli superati) e dice quanto ' +
      'conta il problema per i clienti possibili e se nei dati c’è una prova d’interesse, con i motivi e le fonti, le prove che ' +
      'mancano, i rischi commerciali e le domande. È in autonomia A: suggerisce, non decide e non tocca l’iniziativa. Lo chiedi dalla ' +
      'scheda dell’iniziativa; non si pianifica.'),
  'cto.initiative_review': opinionTaskText(CTO_REVIEW_TASK, CTO_TEXT, 'Parere del CTO sull’iniziativa',
    'Il CTO riceve UNA iniziativa (con le evidenze, il diario e l’ultimo dossier dell’R&D con i controlli superati) e dice se è ' +
      'fattibile tecnicamente, con i motivi e le fonti, i rischi tecnici con la gravità, le dipendenze e le domande. È in autonomia ' +
      'A: suggerisce, non decide e non tocca l’iniziativa. Lo chiedi dalla scheda dell’iniziativa; non si pianifica.'),
  'cfo.initiative_review': opinionTaskText(CFO_REVIEW_TASK, CFO_TEXT, 'Parere del CFO sull’iniziativa',
    'Il CFO riceve UNA iniziativa (con il costo massimo, lo speso e il residuo dal diario, le ricerche attive rispetto al tetto e ' +
      'l’ultimo dossier dell’R&D con i controlli superati) e dice se l’investimento è sostenibile, con i motivi e le fonti, i rischi ' +
      'economici e le domande. Cita solo i numeri ricevuti, non ne calcola di nuovi. È in autonomia A: suggerisce, non decide e non ' +
      'tocca l’iniziativa. Lo chiedi dalla scheda dell’iniziativa; non si pianifica.'),
  'ceo.initiative_recommendation': opinionTaskText(CEO_RECOMMENDATION_TASK, CEO_TEXT, 'Raccomandazione del CEO sull’iniziativa',
    'Il CEO riceve UNA iniziativa con l’ultimo dossier dell’R&D e i pareri del CMO, del CTO e del CFO (solo quelli con i controlli ' +
      'superati, ognuno detto attuale o no), le altre iniziative aperte solo come conteggi e i tetti in uso, e raccomanda di ' +
      'procedere, procedere con condizioni, non procedere o raccogliere altre informazioni. È una raccomandazione, non una ' +
      'decisione: il CEO è in autonomia A e non autorizza, non ferma e non tocca l’iniziativa. La chiedi dalla scheda ' +
      'dell’iniziativa; non si pianifica.'),
  'cto.system_report': {
    taskKey: SYSTEM_REPORT_TASK,
    title: 'Rapporto tecnico del CTO',
    agent: CTO_TEXT,
    intro:
      'Il CTO riceve un riassunto dello stato del sistema (collegamenti, registro delle azioni, consensi, notifiche, modelli, ' +
      'scadenze) fatto solo di conteggi, stati e codici, e scrive un rapporto da leggere. Il rapporto non decide nulla: i ' +
      'controlli restano quelli deterministici del sistema.',
    requestLabel: 'Chiedi un rapporto tecnico',
    confirmTitle: 'Chiedere un rapporto tecnico al CTO?',
    confirmLabel: 'Chiedi il rapporto',
    queued: 'Rapporto in coda: lo scrive il worker, chiamando il modello del CTO. Lo stato si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il rapporto',
    observation: ['osservazione', 'osservazioni'],
    observationsTitle: 'Osservazioni',
    scopeNote: DATA_SCOPE_NOTE,
    groupText: DATA_GROUP_TEXT,
    fieldText: FACT_FIELD_TEXT,
  },
  'cmo.lead_qualification': {
    taskKey: LEAD_TASK,
    title: 'Qualificazione di un lead del CMO',
    agent: CMO_TEXT,
    intro:
      'Il CMO riceve i dati minimi di un lead e i controlli del codice su doppioni e trattative, e propone quanto il lead sembra adatto, ' +
      'che cosa manca, il prossimo passo e, se serve chiedere qualcosa o proporre una chiamata, una bozza di email. È in autonomia A: ' +
      'non cambia lo stato del lead e non invia nulla. Si chiede dalla scheda del lead.',
    requestLabel: 'Chiedi al CMO',
    confirmTitle: 'Chiedere al CMO di qualificare questo lead?',
    confirmLabel: 'Chiedi al CMO',
    queued: 'Qualificazione in coda: la scrive il worker, chiamando il modello del CMO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'la qualificazione',
    observation: ['rischio', 'rischi'],
    observationsTitle: 'Rischi',
    scopeNote: LEAD_DATA_SCOPE_NOTE,
    groupText: LEAD_DATA_GROUP_TEXT,
    fieldText: LEAD_FACT_FIELD_TEXT,
    valueText: leadValueText,
  },
  'cmo.mail_triage': {
    taskKey: MAIL_TASK,
    title: 'Smistamento della posta del CMO',
    agent: CMO_TEXT,
    intro:
      'Il CMO riceve i dati minimi di un messaggio arrivato in casella da un mittente sconosciuto (oggetto, estratto, dominio) e i conteggi ' +
      'dei confronti con l’anagrafica, e propone un’etichetta, quanto è sicuro, il motivo e un’azione. È in autonomia A: non accetta né ' +
      'scarta il candidato e non risponde a nessuno. Si chiede dalla posta, per un candidato o in un lotto.',
    requestLabel: 'Smista con il CMO',
    confirmTitle: 'Chiedere al CMO di smistare questo messaggio?',
    confirmLabel: 'Chiedi al CMO',
    queued: 'Smistamento in coda: lo scrive il worker, chiamando il modello del CMO. La pagina si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'lo smistamento',
    observation: ['controllo', 'controlli'],
    observationsTitle: 'Controlli',
    scopeNote: MAIL_DATA_SCOPE_NOTE,
    groupText: MAIL_DATA_GROUP_TEXT,
    fieldText: MAIL_FACT_FIELD_TEXT,
    valueText: mailTriageValueText,
  },
  'cmo.offer_draft': {
    taskKey: OFFER_TASK,
    title: 'Bozza d’offerta del CMO',
    agent: CMO_TEXT,
    intro:
      'Il CMO riceve i dati minimi di una trattativa aperta e il listino attivo nella sua valuta, e propone oggetto, testo e voci del ' +
      'listino con le quantità, più le domande ancora aperte. È in autonomia A: non scrive prezzi né condizioni, non crea versioni e non ' +
      'invia nulla. Si chiede dalla scheda della trattativa; gli importi li mette il sistema dal listino.',
    requestLabel: 'Chiedi la bozza al CMO',
    confirmTitle: 'Chiedere al CMO una bozza d’offerta per questa trattativa?',
    confirmLabel: 'Chiedi la bozza',
    queued: 'Bozza in coda: la scrive il worker, chiamando il modello del CMO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'la bozza',
    observation: ['controllo', 'controlli'],
    observationsTitle: 'Controlli',
    scopeNote: OFFER_DATA_SCOPE_NOTE,
    groupText: OFFER_DATA_GROUP_TEXT,
    fieldText: OFFER_FACT_FIELD_TEXT,
    valueText: offerValueText,
  },
  'cto.offer_estimate': {
    taskKey: ESTIMATE_TASK,
    title: 'Stima del CTO su una trattativa',
    agent: CTO_TEXT,
    intro:
      'Il CTO riceve i dati minimi di una trattativa aperta (titolo, stadio, qualificazione del lead, ultima versione dell’offerta ripulita ' +
      'e senza prezzi) e propone la soluzione tecnica, le fasi con le giornate minime e massime di una persona, dipendenze, rischi e ipotesi. ' +
      'È in autonomia A: non scrive importi né margini, non cambia l’offerta e non invia nulla. Si chiede dalla scheda della trattativa; ' +
      'il costo e il margine li calcola il sistema dal costo giornaliero che dichiari tu.',
    requestLabel: 'Chiedi una stima al CTO',
    confirmTitle: 'Chiedere al CTO una stima del lavoro per questa trattativa?',
    confirmLabel: 'Chiedi la stima',
    queued: 'Stima in coda: la scrive il worker, chiamando il modello del CTO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'la stima',
    observation: ['controllo', 'controlli'],
    observationsTitle: 'Controlli',
    scopeNote: ESTIMATE_DATA_SCOPE_NOTE,
    groupText: ESTIMATE_DATA_GROUP_TEXT,
    fieldText: ESTIMATE_FACT_FIELD_TEXT,
    valueText: estimateValueText,
  },
  'cfo.offer_review': {
    taskKey: REVIEW_TASK,
    title: 'Parere del CFO su un’offerta',
    agent: CFO_TEXT,
    intro:
      'Il CFO riceve i numeri già calcolati dal sistema per l’ultima versione dell’offerta di una trattativa aperta (voci e importi, ' +
      'margine con il costo giornaliero e la soglia, stima del CTO usata, pagamenti del cliente in soli conteggi e somme) e dà un parere ' +
      'su costi, margine, ipotesi e rischi. È in autonomia A: non ricalcola, non propone prezzi né sconti, non approva e non invia nulla. ' +
      'Si chiede dalla scheda della trattativa, quando il margine è calcolato.',
    requestLabel: 'Chiedi un parere al CFO',
    confirmTitle: 'Chiedere al CFO un parere su questa offerta?',
    confirmLabel: 'Chiedi il parere',
    queued: 'Parere in coda: lo scrive il worker, chiamando il modello del CFO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il parere',
    observation: ['rilievo', 'rilievi'],
    observationsTitle: 'Rilievi',
    scopeNote: REVIEW_DATA_SCOPE_NOTE,
    groupText: REVIEW_DATA_GROUP_TEXT,
    fieldText: REVIEW_FACT_FIELD_TEXT,
    valueText: reviewValueText,
  },
  'ceo.offer_assessment': {
    taskKey: ASSESSMENT_TASK,
    title: 'Valutazione del CEO su un’offerta',
    agent: CEO_TEXT,
    intro:
      'Il CEO riceve i numeri già calcolati dal sistema per l’ultima versione dell’offerta di una trattativa aperta (voci e importi, margine), ' +
      'gli esiti superati della stima del CTO, della qualificazione del lead e del parere del CFO, le rate scadute del cliente e le altre ' +
      'trattative aperte in soli conteggi e somme, e valuta priorità, condizioni e sostenibilità, con un suggerimento. È in autonomia A: non ' +
      'ricalcola, non propone prezzi né sconti, non approva e non invia nulla. Si chiede dalla scheda della trattativa, quando il margine è calcolato.',
    requestLabel: 'Chiedi una valutazione al CEO',
    confirmTitle: 'Chiedere al CEO una valutazione di questa offerta?',
    confirmLabel: 'Chiedi la valutazione',
    queued: 'Valutazione in coda: la scrive il worker, chiamando il modello del CEO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'la valutazione',
    observation: ['motivo', 'motivi'],
    observationsTitle: 'Motivi',
    scopeNote: ASSESSMENT_DATA_SCOPE_NOTE,
    groupText: ASSESSMENT_DATA_GROUP_TEXT,
    fieldText: ASSESSMENT_FACT_FIELD_TEXT,
    valueText: assessmentValueText,
  },
  'cfo.commentary': {
    taskKey: COMMENTARY_TASK,
    title: 'Commento del CFO ai numeri del cruscotto',
    agent: CFO_TEXT,
    intro:
      'Il CFO riceve i numeri del cruscotto dell’amministrazione di un anno, già calcolati dal sistema (andamento, crediti e debiti, cassa ' +
      'attesa, IVA stimata, concentrazione, ricorrente, vendite in arrivo, provvigioni, segnali) senza nomi, e li commenta: che cosa ' +
      'osservare, i segnali, le domande e i suggerimenti. È in autonomia A: non ricalcola, non sollecita, non paga e non decide nulla. Si ' +
      'chiede dal cruscotto, solo a mano.',
    requestLabel: 'Chiedi un commento al CFO',
    confirmTitle: 'Chiedere al CFO un commento ai numeri del cruscotto?',
    confirmLabel: 'Chiedi il commento',
    queued: 'Commento in coda: lo scrive il worker, chiamando il modello del CFO. La sezione si aggiorna da sé; se il worker non è avviato, resta in coda.',
    the: 'il commento',
    observation: ['osservazione', 'osservazioni'],
    observationsTitle: 'Osservazioni',
    scopeNote: COMMENTARY_DATA_SCOPE_NOTE,
    groupText: COMMENTARY_DATA_GROUP_TEXT,
    fieldText: COMMENTARY_FACT_FIELD_TEXT,
    valueText: commentaryValueText,
  },
  'ceo.task_update': taskUpdateText('ceo.task_update', CEO_TEXT),
  'cfo.task_update': taskUpdateText('cfo.task_update', CFO_TEXT),
  'cmo.task_update': taskUpdateText('cmo.task_update', CMO_TEXT),
  'cto.task_update': taskUpdateText('cto.task_update', CTO_TEXT),
  'rnd.task_update': taskUpdateText('rnd.task_update', RND_TEXT),
};

/**
 * Ordine delle schede di richiesta e pianificazione in `/rapporti`: prima il briefing, poi le proposte di compito del CEO, poi il rapporto della sera, poi il
 * rapporto tecnico, infine la rassegna settimanale della ricerca. La
 * qualificazione di un lead non ha scheda qui: si chiede dalla scheda del lead e non si pianifica.
 */
export const REPORT_TASK_ORDER: readonly SchedulableReportTaskKey[] = [BRIEFING_TASK, PLANNING_TASK, EVENING_TASK, SYSTEM_REPORT_TASK, WEEKLY_REVIEW_TASK];

/**
 * Compiti nel filtro dell'elenco di `/rapporti`: tutti, quelli del CMO (su un lead, su un candidato della posta, su una
 * trattativa), la stima del CTO, il parere del CFO e la valutazione del CEO su una trattativa per ultimi.
 */
export const REPORT_FILTER_ORDER: readonly AgentReportTaskKey[] = [
  BRIEFING_TASK,
  PLANNING_TASK,
  EVENING_TASK,
  SYSTEM_REPORT_TASK,
  WEEKLY_REVIEW_TASK,
  ...AGENT_TASK_UPDATE_TASK_KEYS,
  LEAD_TASK,
  MAIL_TASK,
  OFFER_TASK,
  ESTIMATE_TASK,
  REVIEW_TASK,
  ASSESSMENT_TASK,
  COMMENTARY_TASK,
  INITIATIVE_DOSSIER_TASK,
  CMO_REVIEW_TASK,
  CTO_REVIEW_TASK,
  CFO_REVIEW_TASK,
  CEO_RECOMMENDATION_TASK,
];

/** Parole del compito; uno che l'interfaccia non conosce si dice per quello che è. */
export function reportTask(taskKey: string): ReportTaskText {
  if (Object.hasOwn(REPORT_TASKS, taskKey)) return REPORT_TASKS[taskKey as AgentReportTaskKey];
  const agentKey = taskKey.split('.')[0] ?? taskKey;
  const name = agentText(agentKey);
  return {
    taskKey,
    title: `Rapporto ${taskKey}`,
    agent: { name, modelHref: `/impostazioni/modelli/${encodeURIComponent(agentKey)}` },
    intro: '',
    requestLabel: 'Chiedi il rapporto',
    confirmTitle: 'Chiedere il rapporto?',
    confirmLabel: 'Chiedi il rapporto',
    queued: 'Rapporto in coda.',
    the: 'il rapporto',
    observation: ['osservazione', 'osservazioni'],
    observationsTitle: 'Osservazioni',
    scopeNote: 'dati in forma chiusa',
    groupText: {},
    fieldText: {},
  };
}

/** Gruppi di dati in parole, con le etichette del compito. */
export const dataGroupsText = (taskKey: string, groups: readonly string[]): string => {
  const text = reportTask(taskKey).groupText;
  return groups.map((group) => text[group] ?? group).join(', ');
};

/** Area di una voce del rapporto, con le parole del compito. */
export function reportAreaText(taskKey: string, area: string): string {
  if (taskKey === BRIEFING_TASK) return Object.hasOwn(BRIEFING_AREA_TEXT, area) ? BRIEFING_AREA_TEXT[area as BriefingArea] : area;
  if (taskKey === EVENING_TASK) return eveningAreaText(area);
  return areaText(area);
}

// ——— Home: briefing di oggi ———

const romeDay = (date: Date): string => {
  const parts = zonedParts(date);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
};

/** Il briefing completato è di oggi (finito oggi nel fuso di Roma)? Solo allora la Home ne mostra la sintesi. */
export function isTodayBriefing(latest: Pick<AgentReportListItem, 'taskKey' | 'status' | 'finishedAt'> | null | undefined, now: Date): boolean {
  if (!latest || latest.taskKey !== BRIEFING_TASK || latest.status !== 'completed' || latest.finishedAt === null) return false;
  const finished = new Date(latest.finishedAt);
  if (Number.isNaN(finished.getTime())) return false;
  return romeDay(finished) === romeDay(now);
}
