// Nomi in italiano, colori e testi della posta in sola lettura: letture della casella, esiti, avvisi, candidati lead e
// stato di ciascuna lettura. Esiti, permessi e conteggi li decidono API e worker: qui si sceglie solo come mostrarli.
// Mai un valore delle credenziali né l'indirizzo della casella: l'API non li conosce. Provato in mail-labels.test.ts.
import {
  MAIL_OPERATIONS,
  type MailCandidateStatus,
  type MailConnectionResponse,
  type MailOutcomeCode,
  type MailPurpose,
  type MailRunCounts,
  type MailRunResponse,
  type MailRunStatus,
  type MailTrigger,
  type MailWarning,
  type MailWarningCode,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { operationLabel, ruleText } from './governance-labels';
import { SYSTEM_SLEPT_TEXT } from './system-sleep-labels';

// ——— Letture ———

export const MAIL_PURPOSE: Record<MailPurpose, { label: string; short: string; text: string }> = {
  leads: {
    label: 'Lettura commerciale',
    short: 'Candidati lead',
    text: 'Posta in arrivo: i messaggi che non sono posta automatica né di mittenti già noti diventano candidati lead, da accettare o scartare.',
  },
  f24: {
    label: 'Lettura amministrativa',
    short: 'F24',
    text: 'Messaggi con un PDF di F24 allegato: diventano bozze di F24 da controllare sull’originale e confermare.',
  },
};

export const MAIL_RUN_STATUS: Record<MailRunStatus, Label> = {
  queued: { label: 'In coda', tone: 'accent' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Completata', tone: 'success' },
  failed: { label: 'Non completata', tone: 'danger' },
  skipped: { label: 'Saltata', tone: 'neutral' },
};

export const MAIL_TRIGGER: Record<MailTrigger, string> = {
  manual: 'Avviata dalla dashboard',
  schedule: 'Pianificazione',
};

export const isActiveMailRun = (status: MailRunStatus): boolean => status === 'queued' || status === 'running';

/** Esito di una lettura non completata o saltata, in parole. Nomina le variabili, mai i loro valori. */
export const MAIL_OUTCOME: Record<MailOutcomeCode, string> = {
  NOT_CONFIGURED:
    'Credenziali non configurate: nel .env del worker manca almeno una tra GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN e GMAIL_MAILBOX.',
  DENIED: 'Lettura negata dal Governor.',
  UNAUTHORIZED: 'Google ha rifiutato le credenziali: consenso scaduto o revocato, oppure client errato. Va rifatto il consenso dal terminale.',
  FORBIDDEN: 'Google ha negato l’accesso: manca il permesso di sola lettura, oppure l’app è bloccata dall’amministratore del dominio.',
  MAILBOX_MISMATCH: 'Il consenso autorizza una casella diversa da quella indicata nel .env del worker.',
  RATE_LIMITED: 'Limiti di Gmail raggiunti: troppe richieste, attesa oltre il tetto o tentativi finiti.',
  NOT_SENT: 'Gmail non raggiunto: la richiesta non è partita (rete del computer assente o server non trovato).',
  NETWORK: 'Gmail non raggiungibile (rete).',
  TIMEOUT: 'Gmail non ha risposto in tempo.',
  SERVER_ERROR: 'Errore del servizio Gmail.',
  RESPONSE_INVALID: 'Risposta di Gmail non leggibile.',
  REQUEST_REJECTED: 'Gmail ha respinto la richiesta.',
  ALREADY_RUNNING: 'Un’altra lettura con lo stesso scopo era già in corso.',
  INTERNAL: 'Errore interno del worker.',
  WORKER_STOPPED: 'Il worker si è fermato in ordine durante la lettura: chiusa subito, senza un nuovo tentativo.',
  WORKER_LOST: 'Il worker ha smesso di dare segni di vita durante la lettura (arresto imprevisto): chiusa senza un nuovo tentativo.',
  SYSTEM_SLEPT: SYSTEM_SLEPT_TEXT,
};

/** Avvisi della lettura: non la bloccano, vanno guardati. */
export const MAIL_WARNING: Record<MailWarningCode, string> = {
  LIMIT_REACHED: 'Tetto di messaggi raggiunto: i più vecchi si leggono alla prossima lettura',
  MESSAGE_SKIPPED: 'Messaggio non valutato',
  IGNORED_BY_REASON: 'Messaggi scartati dalle regole',
  F24_INCOMPLETE: 'Bozza di F24 da compilare',
  F24_NOT_RECOGNIZED: 'PDF non riconosciuto come F24',
  F24_TOO_LARGE: 'PDF troppo grande: non analizzato',
  F24_UNREADABLE: 'PDF illeggibile',
  F24_ENCRYPTED: 'PDF protetto da password',
  F24_NOT_DOWNLOADABLE: 'Allegato non scaricabile',
  WARNINGS_TRUNCATED: 'Altri avvisi solo contati',
};

/** Avvisi che riguardano una bozza di F24: rimandano alle bozze da controllare. */
export const isF24Warning = (code: MailWarningCode): boolean => code.startsWith('F24_');

/** Avvisi solo informativi (conteggi degli scarti per motivo): si mostrano, ma non sono un problema da guardare. */
export const isInfoWarning = (code: MailWarningCode): boolean => code === 'IGNORED_BY_REASON';

/** Avvisi da guardare, senza quelli informativi: è il numero mostrato nel registro delle letture. */
export const mailWarningsToCheck = (warnings: readonly MailWarning[]): number =>
  warnings.filter((warning) => !isInfoWarning(warning.code)).length;

type CountLabel = { key: keyof MailRunCounts; label: string; one: string; many: string };

const MESSAGES_READ: CountLabel = { key: 'messagesRead', label: 'Messaggi letti', one: 'messaggio letto', many: 'messaggi letti' };
const IGNORED: CountLabel = { key: 'messagesIgnored', label: 'Ignorati dalle regole', one: 'ignorato', many: 'ignorati' };
const ALREADY_SEEN: CountLabel = { key: 'messagesAlreadySeen', label: 'Già visti', one: 'già visto', many: 'già visti' };

/** Conteggi di una lettura, per scopo e nell'ordine in cui si mostrano; il plurale serve al riassunto. */
export const MAIL_COUNT_LABELS: Record<MailPurpose, readonly CountLabel[]> = {
  leads: [
    MESSAGES_READ,
    { key: 'candidatesCreated', label: 'Candidati nuovi', one: 'candidato nuovo', many: 'candidati nuovi' },
    IGNORED,
    ALREADY_SEEN,
  ],
  f24: [
    MESSAGES_READ,
    { key: 'attachmentsRead', label: 'Allegati letti', one: 'allegato letto', many: 'allegati letti' },
    { key: 'draftsCreated', label: 'Bozze di F24 create', one: 'bozza di F24 creata', many: 'bozze di F24 create' },
    { key: 'draftsIncomplete', label: 'Bozze da compilare', one: 'bozza da compilare', many: 'bozze da compilare' },
    IGNORED,
    ALREADY_SEEN,
  ],
};

const number = (value: number): string => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

/** Riassunto dei conteggi: i messaggi letti sempre, gli altri solo se non sono zero. */
export function mailCountsText(run: Pick<MailRunResponse, 'purpose' | 'counts'>): string {
  return MAIL_COUNT_LABELS[run.purpose]
    .filter((item) => item.key === 'messagesRead' || run.counts[item.key] > 0)
    .map((item) => `${number(run.counts[item.key])} ${run.counts[item.key] === 1 ? item.one : item.many}`)
    .join(' · ');
}

/** Esito in una riga: in attesa, motivo se non completata o saltata, conteggi se completata. */
export function mailRunOutcomeText(run: MailRunResponse): string {
  if (run.status === 'queued') return 'In attesa del worker.';
  if (run.outcomeCode !== null) return run.message ?? MAIL_OUTCOME[run.outcomeCode];
  return mailCountsText(run);
}

/** Rimando al messaggio negli avvisi (`gmail:<id>`): testo, mai un collegamento. */
export function messageRefLabel(ref: string | null): string | null {
  if (ref === null) return null;
  const match = /^gmail:(.+)$/.exec(ref);
  return match ? `messaggio ${match[1]}` : ref;
}

// ——— Candidati lead ———

export const MAIL_CANDIDATE_STATUS: Record<MailCandidateStatus, Label & { filter: string }> = {
  pending: { label: 'In attesa', tone: 'high', filter: 'In attesa' },
  accepted: { label: 'Accettato', tone: 'success', filter: 'Accettati' },
  discarded: { label: 'Scartato', tone: 'neutral', filter: 'Scartati' },
};

// ——— Stato di ciascuna lettura ———

type MailRead = MailConnectionResponse['reads'][number];

export interface MailReadIssue {
  kind: 'emergency-stop' | 'permission' | 'not-configured' | 'never-run' | 'unverified' | 'last-failed';
  text: string;
  /** Solo per `permission`: le operazioni da concedere all'agente, con il motivo del rifiuto. */
  missing?: Array<{ operationType: string; label: string; reason: string }>;
  /** Solo per `permission`: la risorsa da indicare nella concessione. */
  resource?: string;
}

/**
 * Problemi di una lettura, detti con ciò che l'API restituisce: arresto di emergenza, permesso dell'agente (con
 * l'elenco esatto delle operazioni da concedere), credenziali configurate o no (dall'ultima lettura arrivata al
 * worker), mai provata, ultima non completata. L'API non conosce le credenziali né l'indirizzo della casella.
 */
export function mailReadIssues(read: MailRead, configured: MailConnectionResponse['configured'], resource: string): MailReadIssue[] {
  const issues: MailReadIssue[] = [];
  const denied = read.permission.checks.filter((check) => !check.allowed);
  if (denied.length > 0 && denied.every((check) => check.ruleCode === 'EMERGENCY_STOP')) {
    issues.push({
      kind: 'emergency-stop',
      text: "L'arresto di emergenza è attivo: il Governor nega le letture finché il proprietario non lo toglie.",
    });
  } else if (!read.permission.allowed) {
    // Le operazioni in ordine di MAIL_OPERATIONS, così l'elenco è quello da concedere.
    const missing = MAIL_OPERATIONS[read.purpose].flatMap((operationType) => {
      const check = denied.find((item) => item.operationType === operationType);
      return check ? [{ operationType, label: operationLabel(operationType), reason: ruleText(check.ruleCode) ?? check.reason }] : [];
    });
    issues.push({
      kind: 'permission',
      text: `L'agente ${read.agentKey} non ha il permesso per questa lettura.`,
      missing,
      resource,
    });
  }
  if (configured === 'no') {
    issues.push({
      kind: 'not-configured',
      text: "Credenziali non configurate: l'ultima lettura arrivata al worker non le ha trovate nel suo .env.",
    });
  } else if (read.lastRun === null) {
    issues.push({ kind: 'never-run', text: 'Mai provata: nessuna lettura con questo scopo finora. Avviala con «Leggi ora».' });
  } else if (configured === 'unknown') {
    issues.push({
      kind: 'unverified',
      text: 'Credenziali non ancora provate: nessuna lettura ha raggiunto Gmail. Lo si saprà alla prima lettura che arriva al worker.',
    });
  } else if (read.lastRun.status === 'failed' && read.lastRun.outcomeCode !== null) {
    const code = read.lastRun.outcomeCode;
    if (code !== 'DENIED' && code !== 'ALREADY_RUNNING' && code !== 'NOT_CONFIGURED' && code !== 'WORKER_STOPPED' && code !== 'WORKER_LOST' && code !== 'SYSTEM_SLEPT') {
      issues.push({ kind: 'last-failed', text: `Ultima lettura non completata: ${MAIL_OUTCOME[code]}` });
    }
  }
  return issues;
}

const HEADLINE: Record<MailReadIssue['kind'], Label> = {
  'emergency-stop': { label: 'Arresto di emergenza', tone: 'danger' },
  permission: { label: 'Permesso non concesso', tone: 'warning' },
  'not-configured': { label: 'Credenziali non configurate', tone: 'warning' },
  'never-run': { label: 'Mai provata', tone: 'medium' },
  unverified: { label: 'Credenziali da verificare', tone: 'medium' },
  'last-failed': { label: 'Ultima lettura non completata', tone: 'warning' },
};

/** Titolo dello stato di una lettura: il primo problema, oppure «Pronta». */
export function mailReadHeadline(read: MailRead, configured: MailConnectionResponse['configured'], resource: string): Label {
  const [first] = mailReadIssues(read, configured, resource);
  return first ? HEADLINE[first.kind] : { label: 'Pronta', tone: 'success' };
}
