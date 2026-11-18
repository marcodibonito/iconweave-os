// Rapporti degli agenti visti dall'interfaccia (oggi il rapporto tecnico del CTO): stati, esiti, ragioni per cui non
// partirebbe, aree e gravità del rapporto, gruppi e campi dei dati inviati al modello, in parole. Qui non si decide
// nulla: chi scriverebbe il rapporto, se partirebbe e perché no lo dice l'API (`/agent-reports/preflight`), con la stessa
// decisione della porta d'ingresso dei modelli. Logica pura, provata in agent-report-labels.test.ts.
import type {
  AgentReportBlocker,
  AgentReportListItem,
  AgentReportOutcomeCode,
  AgentReportPreflightCandidate,
  AgentReportPreflightResponse,
  AgentReportRouteState,
  AgentReportStatus,
  ModelRouteValue,
  SystemReportArea,
  SystemReportDataGroup,
  SystemReportLevel,
  SystemReportSeverity,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDate, formatDateTime } from './format';
import { CHATGPT_REAUTHORIZE_COMMAND, REGION_TEXT, regionPlace, ROLE_TEXT, ROUTE_TEXT } from './model-labels';

/** Il solo compito con un rapporto, oggi. */
export const SYSTEM_REPORT_TASK = 'cto.system_report';
export const REPORTS_HREF = '/rapporti';
export const reportHref = (id: string): string => `${REPORTS_HREF}/${encodeURIComponent(id)}`;
export const modelCallHref = (id: string): string => `/impostazioni/modelli/chiamate/${encodeURIComponent(id)}`;
export const catalogEntryHref = (id: string): string => `/impostazioni/modelli/catalogo/${encodeURIComponent(id)}`;
export const CTO_MODEL_HREF = '/impostazioni/modelli/cto';

/** Nota fissa sopra ogni rapporto. */
export const MODEL_TEXT_NOTE = 'È un testo scritto da un modello: verificalo; il sistema non lo usa per decidere nulla.';

/** Che cosa parte verso il modello, sempre detto con le stesse parole. */
export const DATA_SCOPE_NOTE = 'solo conteggi, stati e codici: nessun nome, email, importo o testo';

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
const MODELS_FIX: ReportFix = { text: 'Controlla il modello del CTO.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' };
const CATALOG_FIX: ReportFix = { text: 'Controlla la voce nel catalogo dei modelli.', href: '/impostazioni/modelli/catalogo', linkLabel: 'Catalogo dei modelli' };
const CONNECTIONS_FIX: ReportFix = { text: 'Guarda i collegamenti dei modelli e i passi per configurare la strada nel worker.', href: '/impostazioni/modelli', linkLabel: 'Modelli degli agenti' };

/** Ogni codice d'esito di un rapporto negato o non riuscito, in parole, con che cosa fare. */
export const OUTCOME_TEXT: Readonly<Record<AgentReportOutcomeCode, OutcomeExplanation>> = {
  EMERGENCY_STOP: {
    title: 'Arresto di emergenza attivo',
    text: 'L’arresto di emergenza era attivo: nessuna chiamata è partita.',
    fix: { text: 'Quando l’arresto è tolto, chiedi un nuovo rapporto.', href: '/impostazioni', linkLabel: 'Arresto di emergenza' },
  },
  AGENT_INACTIVE: {
    title: 'Agente disattivato',
    text: 'Il CTO è disattivato (o non registrato in questa azienda): nessuna chiamata è partita.',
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
  MODEL_NOT_ASSIGNED: { title: 'Nessun modello assegnato', text: 'Il CTO non ha un modello: nessuna chiamata è partita.', fix: { ...MODELS_FIX, text: 'Assegna un modello al CTO.' } },
  MODEL_INACTIVE: { title: 'Voce disattivata', text: 'La voce del catalogo assegnata al CTO è disattivata.', fix: { ...MODELS_FIX, text: 'Riattiva la voce o assegna un altro modello al CTO.' } },
  MODEL_REGION_UNKNOWN: { title: 'Regione non calcolabile', text: 'Il sistema non sa calcolare dove la voce tratta i dati, quindi non la usa.', fix: CATALOG_FIX },
  MODEL_CAPABILITY_MISSING: {
    title: 'Mancano le risposte strutturate',
    text: 'Il rapporto chiede risposte strutturate (JSON controllato) e la voce assegnata non le ha.',
    fix: { ...CATALOG_FIX, text: 'Indica la capacità nella voce, se il modello la offre, o assegna un altro modello.' },
  },
  MODEL_DATA_CLASS_DENIED: {
    title: 'Regione non ammessa',
    text: 'La classe dei dati del rapporto non ammette la regione della voce assegnata.',
    fix: { ...MODELS_FIX, text: 'Assegna al CTO un modello che tratta i dati in una regione ammessa.' },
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
    fix: { ...MODELS_FIX, text: 'Assegna al CTO un modello con un contesto più ampio.' },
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
    fix: { text: 'Chiedi un nuovo rapporto; se si ripete, prova un altro modello.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' },
  },
  UNKNOWN: { title: 'Errore inatteso', text: 'Errore inatteso durante la chiamata al modello.', fix: { text: 'Controlla i log del worker, poi chiedi un nuovo rapporto.' } },
  MODEL_REFUSED: {
    title: 'Il modello ha rifiutato',
    text: 'Il modello ha rifiutato di rispondere: nulla è stato salvato.',
    fix: { text: 'Chiedi un nuovo rapporto; se si ripete, prova un altro modello.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' },
  },
  LEASE_EXPIRED: {
    title: 'Interrotto a metà',
    text: 'Il lavoro si è interrotto a metà (worker fermato o chiamata troppo lunga). Il sistema non riprova da solo: un secondo tentativo sarebbe una seconda chiamata.',
    fix: { text: 'Controlla che il worker sia avviato, poi chiedi un nuovo rapporto. La chiamata partita resta nel registro.' },
  },
  QUEUE_EXPIRED: {
    title: 'Mai partito',
    text: 'È rimasto in coda oltre un’ora: il worker non l’ha mai preso in carico.',
    fix: { text: 'Avvia il worker (pnpm dev:worker), poi chiedi un nuovo rapporto.', command: 'pnpm dev:worker' },
  },
  INPUT_INVALID: {
    title: 'Dati fuori forma',
    text: 'I dati letti non rispettavano la forma chiusa prevista: nulla è partito verso il modello.',
    fix: { text: 'È un difetto del programma, non dei dati: segnalalo.' },
  },
};

/**
 * Esito in parole; il limite d'uso del piano ChatGPT si dice per quello che è. Un codice che l'interfaccia non conosce
 * si dice per quello che è.
 */
export function outcomeExplanation(code: string | null, route: ModelRouteValue | null = null): OutcomeExplanation | null {
  if (code === null) return null;
  if (code === 'RATE_LIMITED' && route === 'openai_chatgpt') {
    return {
      title: 'Uso del piano esaurito',
      text: 'L’uso incluso nel piano ChatGPT è finito: il sistema non riprova con ChatGPT e la riserva, se c’era, non è riuscita.',
      fix: { text: 'Riprova quando il piano si rinnova, o assegna al CTO una riserva su un’altra strada.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' },
    };
  }
  if (code === 'AUTH' && route === 'openai_chatgpt') {
    return { ...OUTCOME_TEXT.AUTH, fix: { text: 'Rifai l’accesso nel tuo terminale:', command: CHATGPT_REAUTHORIZE_COMMAND } };
  }
  if (Object.hasOwn(OUTCOME_TEXT, code)) return OUTCOME_TEXT[code as AgentReportOutcomeCode];
  return { title: `Esito ${code}`, text: `Codice senza descrizione nell'interfaccia (${code}).`, fix: { text: 'Controlla i log del worker.' } };
}

/** Esito breve per l'elenco. */
export function shortOutcome(report: Pick<AgentReportListItem, 'status' | 'outcomeCode' | 'reportStatus' | 'findings' | 'model'>): string {
  if (report.status === 'queued') return 'In attesa del worker';
  if (report.status === 'running') return 'Il modello sta scrivendo';
  if (report.status === 'completed') {
    const level = report.reportStatus ? REPORT_LEVEL[report.reportStatus].label : 'Rapporto da leggere';
    const findings = report.findings ? report.findings.critical + report.findings.warning + report.findings.info : 0;
    return `${level} · ${countLabel(findings, 'osservazione', 'osservazioni')}`;
  }
  return outcomeExplanation(report.outcomeCode, report.model?.route ?? null)?.title ?? REPORT_STATUS[report.status].label;
}

// ——— Prima di partire ———

/** Perché il rapporto non partirebbe adesso, con il rimando che lo risolve. */
export function blockerFix(blocker: AgentReportBlocker, preflight: Pick<AgentReportPreflightResponse, 'pending' | 'candidates'>): ReportFix {
  switch (blocker) {
    case 'EMERGENCY_STOP':
      return { text: 'L’arresto di emergenza è attivo: nessun modello viene chiamato.', href: '/impostazioni', linkLabel: 'Arresto di emergenza' };
    case 'AGENT_MISSING':
      return { text: 'Il CTO non è registrato in questa azienda.', href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' };
    case 'AGENT_INACTIVE':
      return { text: 'Il CTO è disattivato.', href: '/impostazioni/agenti', linkLabel: 'Agenti e permessi' };
    case 'TASK_UNKNOWN':
    case 'TASK_NOT_OF_AGENT':
      return { text: 'Il compito del rapporto non è registrato per il CTO: è un difetto del programma.' };
    case 'MODEL_NOT_ASSIGNED':
      return { text: 'Il CTO non ha un modello.', href: CTO_MODEL_HREF, linkLabel: 'Assegna un modello al CTO' };
    case 'MODEL_INACTIVE':
      return { text: 'La voce assegnata al CTO è disattivata.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' };
    case 'MODEL_DATA_CLASS_DENIED':
      return { text: 'La regione della voce assegnata non è ammessa per questi dati.', href: CTO_MODEL_HREF, linkLabel: 'Modello del CTO' };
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

/** Testo della conferma: chi lo scrive, con quale strada, dove, che cosa parte, quanto costa. */
export function requestConfirmMessage(preflight: Pick<AgentReportPreflightResponse, 'candidates' | 'willUse' | 'dataGroups'>): string {
  const { first, then } = plannedCandidates(preflight);
  const groups = preflight.dataGroups.map((group) => DATA_GROUP_TEXT[group] ?? group).join(', ');
  const parts: string[] = [];
  if (first?.entry) {
    parts.push(`Lo scriverà ${entryLine(first.entry)}.`);
    parts.push(`Il modello tratta i dati ${regionPlace(first.region)}${first.status === 'forced' ? ', ammesso solo da una forzatura' : ''}.`);
    if (then?.entry) parts.push(`Se non risponde o rifiuta, ci prova la riserva ${entryLine(then.entry)}, ${regionPlace(then.region)}.`);
  }
  parts.push(`Verranno inviati: ${groups}. Sono ${DATA_SCOPE_NOTE}.`);
  if (first?.entry) parts.push(costText(first.entry));
  parts.push('Il sistema non riprova da solo e non usa il rapporto per decidere nulla.');
  return parts.join(' ');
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

/** Etichetta di un percorso; un campo senza etichetta (forma più nuova dell'interfaccia) si mostra col suo nome. */
export const factFieldText = (path: string): string => FACT_FIELD_TEXT[path] ?? path.split('.').at(-1) ?? path;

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

/** Albero dei dati inviati con le etichette, nell'ordine dei gruppi dello schema (poi gli altri campi). */
export function factTree(value: Record<string, unknown>, order: readonly string[] = Object.keys(DATA_GROUP_TEXT)): FactNode[] {
  const keys = [...order.filter((key) => key in value), ...Object.keys(value).filter((key) => !order.includes(key))];
  return keys.map((key) => factNode(key, value[key]));
}

function factNode(path: string, value: unknown): FactNode {
  const label = factFieldText(path);
  if (isRecord(value)) return { kind: 'group', path, label, children: Object.keys(value).map((key) => factNode(`${path}.${key}`, value[key])) };
  if (Array.isArray(value)) {
    if (value.every((item) => !isRecord(item) && !Array.isArray(item))) {
      return { kind: 'value', path, label, text: value.length === 0 ? 'nessuno' : value.map(factValueText).join(', ') };
    }
    return {
      kind: 'list',
      path,
      label,
      empty: value.length === 0,
      items: value.map((item) => (isRecord(item) ? Object.keys(item).map((key) => factNode(`${path}[].${key}`, item[key])) : [factNode(`${path}[]`, item)])),
    };
  }
  return { kind: 'value', path, label, text: factValueText(value) };
}
