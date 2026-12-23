// Backup cifrati e prova di ripristino visti dall'interfaccia (Impostazioni · Backup, migrazione 0062): parole e toni di
// stati, errori, controlli e passi del collegamento, righe della Home e del riepilogo di Impostazioni. Qui non si
// ricava nessuno stato: si traducono i codici che l'API ha già calcolato. Chiave, cartella e comandi li conosce solo il
// worker: qui non compaiono mai. Logica pura, provata in backup-labels.test.ts.
import type {
  BackupAttentionValue,
  BackupConfigIssueValue,
  BackupConnectionResponse,
  BackupRestoreCheckResponse,
  BackupRestoreCheckValue,
  BackupRunDetailResponse,
  BackupRunErrorValue,
  BackupRunKindValue,
  BackupRunOriginValue,
  BackupRunResponse,
  BackupRunStatusValue,
  BackupSummaryResponse,
  BackupTurnStateValue,
} from '@iconweave/contracts';
import { BACKUP_RUN_KIND_VALUES, BACKUP_RUN_STATUS_VALUES, BACKUP_UNSCHEDULED_STALE_DAYS_VALUE } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDate, formatDateTime } from './format';
import type { FilterSpec } from './list-params';
import { isSystemSlept, SYSTEM_SLEPT_STATUS, SYSTEM_SLEPT_TEXT } from './system-sleep-labels';

export const BACKUP_HREF = '/impostazioni/backup';
export const backupHref = (id: string): string => `${BACKUP_HREF}/${encodeURIComponent(id)}`;

/** Avviso fisso: la copia sta sulla stessa macchina del database. */
export const NOT_EXTERNAL_NOTE =
  'La copia non è ancora esterna: sta sulla stessa macchina del database, cifrata. Protegge da errori e cancellazioni, non dalla perdita della macchina. Lo spostamento fuori sede arriva con la scelta del server e del gestore dei segreti (D04).';

/** Che cosa fa e che cosa non fa la prova di ripristino. */
export const RESTORE_TEST_NOTE =
  'La prova decifra la copia e la ripristina su un database usa e getta dello stesso server, mai su quello in uso; poi controlla migrazioni, tabelle e la lettura di registro, consensi, audit ed eventi, e misura il tempo contro l’RTO. Alla fine il database di prova si cancella.';

/** Nota sulla chiave: la vede solo il worker. */
export const KEY_NOTE =
  'La chiave di cifratura la conosce solo il worker: qui compare soltanto la sua impronta. Senza la chiave le copie non si leggono: conservala anche fuori da questa macchina. L’arresto di emergenza non ferma i backup.';

/** La pianificazione su un computer che dorme: che cosa succede e che cosa no. */
export const SLEEPING_NOTE =
  'Se all’ora scelta il computer dorme o il worker è fermo, la copia parte quando il worker torna in funzione, di solito entro un minuto. Si recupera solo l’ultimo turno e un turno non riuscito non si ritenta. A computer spento non parte nulla, e la copia resta su questo computer.';

export const BACKUP_KIND: Record<BackupRunKindValue, string> = { backup: 'Copia', restore_test: 'Prova di ripristino' };
export const BACKUP_ORIGIN: Record<BackupRunOriginValue, string> = { manual: 'Chiesta a mano', scheduled: 'Pianificata' };

export const BACKUP_STATUS: Record<BackupRunStatusValue, Label> = {
  queued: { label: 'In coda', tone: 'neutral' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Riuscita', tone: 'success' },
  failed: { label: 'Non riuscita', tone: 'danger' },
};

/** Stato di una prova: «riuscita» solo con tutti i controlli superati (lo dice l'API con `passed`). */
export function backupStatusLabel(run: Pick<BackupRunResponse, 'kind' | 'status' | 'passed'> & { errorCode?: string | null }): Label {
  if (run.status === 'failed' && isSystemSlept(run.errorCode)) return SYSTEM_SLEPT_STATUS;
  if (run.kind === 'restore_test' && run.status === 'completed') return run.passed ? { label: 'Ripristino riuscito', tone: 'success' } : BACKUP_STATUS.failed;
  return BACKUP_STATUS[run.status];
}

export const BACKUP_ERROR_TEXT: Record<BackupRunErrorValue, string> = {
  KEY_MISSING: 'Il worker non ha la chiave di cifratura (o non è valida): esegui pnpm backup:setup nel tuo terminale e riavvia il worker.',
  DIR_MISSING: 'La cartella dei backup manca o non è utilizzabile: controlla BACKUP_DIR nel .env del worker.',
  COMMAND_MISSING: 'Mancano i comandi di PostgreSQL (pg_dump o pg_restore) o non sono validi: controlla il .env del worker.',
  DUMP_FAILED: 'pg_dump non è riuscito: la copia non c’è. Il motivo esatto non si salva (potrebbe contenere dati): guarda che il database e il comando funzionino.',
  ENCRYPTION_FAILED: 'La cifratura o la scrittura del file non è riuscita (spazio su disco, permessi): il file a metà è stato tolto.',
  FILE_MISSING: 'Il file della copia non c’è più nella cartella dei backup.',
  FILE_TAMPERED: 'Il file della copia è cambiato o rovinato: l’impronta o il controllo della cifratura non tornano. Non è una copia affidabile.',
  KEY_MISMATCH: 'La copia è stata cifrata con un’altra chiave: con la chiave di adesso non si legge.',
  RESTORE_FAILED: 'pg_restore non è riuscito sul database di prova: la copia non si ripristina così com’è. Il database di prova è stato cancellato.',
  CHECK_FAILED: 'Il ripristino è andato, ma almeno un controllo non torna: guarda i controlli qui sotto.',
  LEASE_EXPIRED: 'Il worker si è fermato a metà (riavvio o caduta): l’esecuzione è stata chiusa senza un nuovo tentativo.',
  WORKER_STOPPED: 'Il worker si è fermato in ordine durante l’esecuzione: chiusa subito, senza un nuovo tentativo. Chiedila di nuovo.',
  WORKER_LOST: 'Il worker ha smesso di dare segni di vita durante l’esecuzione (arresto imprevisto): chiusa senza un nuovo tentativo. Chiedila di nuovo.',
  QUEUE_EXPIRED: 'Il worker non l’ha presa in carico per un’ora: chiusa senza un nuovo tentativo. Controlla che il worker sia avviato.',
  SYSTEM_SLEPT: SYSTEM_SLEPT_TEXT,
};

export const backupErrorText = (code: string | null): string | null =>
  code === null ? null : (BACKUP_ERROR_TEXT[code as BackupRunErrorValue] ?? `Errore ${code}`);

export const BACKUP_CHECK_TEXT: Record<BackupRestoreCheckValue, string> = {
  MIGRATIONS: 'Migrazioni del database ripristinato',
  TABLES: 'Tabelle del database ripristinato',
  READ_LEDGER: 'Lettura del registro delle azioni',
  READ_APPROVALS: 'Lettura dei consensi',
  READ_AUDIT: 'Lettura dell’audit',
  READ_DOMAIN_EVENTS: 'Lettura degli eventi di dominio',
  RTO: 'Tempo del ripristino entro l’RTO',
};

/** Atteso e trovato di un controllo, in parole (solo numeri). Per l'RTO il worker salva secondi: qui si dicono in minuti. */
export function backupCheckDetail(check: BackupRestoreCheckResponse): string {
  if (check.expected === null && check.found === null) return check.ok ? 'Superato' : 'Non superato';
  if (check.code === 'RTO') {
    const minutes = (seconds: number | null) => (seconds === null ? '—' : `${Math.ceil(seconds / 60)} min`);
    return `${minutes(check.found)} su un massimo di ${minutes(check.expected)}`;
  }
  return `Atteso ${check.expected ?? '—'}, trovato ${check.found ?? '—'}`;
}

export const BACKUP_CONFIG_ISSUE_TEXT: Record<BackupConfigIssueValue, string> = {
  KEY_MISSING: 'Manca la chiave di cifratura: esegui pnpm backup:setup nel tuo terminale (la mostra una volta sola).',
  KEY_INVALID: 'La chiave di cifratura nel .env non è valida (servono 32 byte in base64): rigenerala solo se non hai copie da leggere.',
  DIR_MISSING: 'Manca BACKUP_DIR, o la cartella non esiste: creala fuori dal progetto e scrivila nel .env.',
  DIR_NOT_ABSOLUTE: 'BACKUP_DIR deve essere un percorso assoluto.',
  DIR_INSIDE_PROJECT: 'BACKUP_DIR è dentro il progetto: una copia del database finirebbe vicino al codice. Scegline una fuori.',
  DUMP_COMMAND_MISSING: 'Manca BACKUP_PG_DUMP_COMMAND (per esempio con Docker: ["docker","exec","-i","-e","PGPASSWORD","<container>","pg_dump"]).',
  RESTORE_COMMAND_MISSING: 'Manca BACKUP_PG_RESTORE_COMMAND (come sopra, con pg_restore).',
  COMMAND_INVALID: 'Un comando di PostgreSQL non è un array JSON di argomenti valido.',
};

export const BACKUP_ATTENTION_TEXT: Record<BackupAttentionValue, string> = {
  NOT_CONFIGURED: 'Backup non configurati nel worker.',
  NO_BACKUP: 'Nessuna copia riuscita finora.',
  BACKUP_STALE: 'Con la pianificazione accesa, l’ultima copia riuscita ha più di 24 ore (oltre l’RPO). Controlla che il worker sia in funzione, oppure chiedi «Copia adesso».',
  BACKUP_STALE_UNSCHEDULED: `L’ultima copia riuscita ha più di ${BACKUP_UNSCHEDULED_STALE_DAYS_VALUE} giorni (soglia proposta) e la pianificazione è spenta: chiedi «Copia adesso», oppure accendi la pianificazione nelle impostazioni dei backup.`,
  RESTORE_TEST_NOT_RECENT: 'Nessuna prova di ripristino riuscita di recente.',
  LAST_RUN_FAILED: 'L’ultima esecuzione non è riuscita.',
};

export const BACKUP_BLOCK_TEXT: Record<NonNullable<BackupSummaryResponse['backupBlockedBy'] | BackupRunDetailResponse['restoreTestBlockedBy']>, string> = {
  NOT_CONFIGURED: 'Spento: i backup non sono configurati nel worker (vedi i passi qui sopra).',
  RUN_PENDING: 'Spento: una copia o una prova è già in coda o in corso. Si fa una cosa alla volta.',
  NOT_A_BACKUP: 'Questa è una prova di ripristino: si prova una copia.',
  NOT_COMPLETED: 'Si prova solo una copia riuscita.',
  FILE_REMOVED: 'Il file di questa copia è stato tolto dalla rotazione: provane una più recente.',
};

// ——— Passi del collegamento ———

export type BackupStepState = 'done' | 'missing' | 'unknown';

export const BACKUP_STEP_STATE: Record<BackupStepState, Label> = {
  done: { label: 'Fatto', tone: 'success' },
  missing: { label: 'Manca', tone: 'danger' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

export interface BackupStep {
  key: 'key' | 'dir' | 'commands' | 'copy' | 'restore';
  title: string;
  text: string;
  state: BackupStepState;
  /** Che cosa fare quando manca (problemi dichiarati dal worker). */
  todo: string[];
}

const KEY_ISSUES: readonly BackupConfigIssueValue[] = ['KEY_MISSING', 'KEY_INVALID'];
const DIR_ISSUES: readonly BackupConfigIssueValue[] = ['DIR_MISSING', 'DIR_NOT_ABSOLUTE', 'DIR_INSIDE_PROJECT'];
const COMMAND_ISSUES: readonly BackupConfigIssueValue[] = ['DUMP_COMMAND_MISSING', 'RESTORE_COMMAND_MISSING', 'COMMAND_INVALID'];

/** Passi onesti dello stato: configurazione dichiarata dal worker, poi una copia e una prova riuscite. */
export function backupSteps(summary: Pick<BackupSummaryResponse, 'connection' | 'lastBackup' | 'lastRestorePassed'>): BackupStep[] {
  const { connection } = summary;
  const config = (issues: readonly BackupConfigIssueValue[]): Pick<BackupStep, 'state' | 'todo'> => {
    if (connection.configured === null) return { state: 'unknown', todo: [] };
    const found = connection.issues.filter((issue) => issues.includes(issue));
    return found.length === 0 ? { state: 'done', todo: [] } : { state: 'missing', todo: found.map((issue) => BACKUP_CONFIG_ISSUE_TEXT[issue]) };
  };
  return [
    {
      key: 'key',
      title: 'Chiave di cifratura',
      text: connection.keyFingerprint ? `Impronta della chiave in uso: ${connection.keyFingerprint}.` : 'AES-256, generata da pnpm backup:setup e letta solo dal worker.',
      ...config(KEY_ISSUES),
    },
    { key: 'dir', title: 'Cartella dei backup', text: 'Una cartella fuori dal progetto, solo per il worker (700, file 600).', ...config(DIR_ISSUES) },
    { key: 'commands', title: 'Comandi di PostgreSQL', text: 'pg_dump e pg_restore, eseguiti senza shell.', ...config(COMMAND_ISSUES) },
    {
      key: 'copy',
      title: 'Una copia riuscita',
      text: summary.lastBackup ? `Ultima il ${formatDateTime(summary.lastBackup.finishedAt)}.` : 'Nessuna copia riuscita finora: chiedila con «Copia adesso».',
      state: summary.lastBackup ? 'done' : 'missing',
      todo: [],
    },
    {
      key: 'restore',
      title: 'Una prova di ripristino riuscita',
      text: summary.lastRestorePassed
        ? `Ultima riuscita il ${formatDateTime(summary.lastRestorePassed.finishedAt)}.`
        : 'Nessuna prova riuscita: finché non c’è, la copia non è dimostrata.',
      state: summary.lastRestorePassed ? 'done' : 'missing',
      todo: [],
    },
  ];
}

/** Titolo breve dello stato del collegamento (per la pillola dell'intestazione). */
export function backupHeadline(connection: BackupConnectionResponse): Label {
  if (connection.configured === null) return { label: 'Stato non ancora noto', tone: 'neutral' };
  return connection.configured ? { label: 'Configurati', tone: 'success' } : { label: 'Non configurati', tone: 'danger' };
}

// ——— RPO e RTO ———

/** Ultima copia confrontata con l'RPO, in parole. */
export function rpoText(summary: Pick<BackupSummaryResponse, 'lastBackup' | 'rpoHours'>): { text: string; tone: Label['tone'] } {
  const last = summary.lastBackup;
  if (!last) return { text: `Nessuna copia: l’obiettivo è perdere al più ${summary.rpoHours} ore di dati (RPO proposto).`, tone: 'danger' };
  const age = last.ageHours === 0 ? 'meno di un’ora fa' : `${countLabel(last.ageHours, 'ora', 'ore')} fa`;
  return last.withinRpo
    ? { text: `Ultima copia ${age}: entro l’RPO proposto di ${summary.rpoHours} ore.`, tone: 'success' }
    : { text: `Ultima copia ${age}: oltre l’RPO proposto di ${summary.rpoHours} ore.`, tone: 'danger' };
}

/** Ultima prova confrontata con l'RTO, in parole. */
export function rtoText(summary: Pick<BackupSummaryResponse, 'lastRestoreTest' | 'rtoHours'>): { text: string; tone: Label['tone'] } {
  const test = summary.lastRestoreTest;
  if (!test) return { text: `Nessuna prova: l’obiettivo è ripristinare entro ${summary.rtoHours} ore (RTO proposto).`, tone: 'warning' };
  const minutes = test.durationMs === null ? null : Math.ceil(test.durationMs / 60_000);
  const took = minutes === null ? 'durata non nota' : `${countLabel(minutes, 'minuto', 'minuti')}`;
  if (!test.passed) return { text: `Ultima prova non riuscita (${took}): il ripristino non è dimostrato.`, tone: 'danger' };
  return test.withinRto
    ? { text: `Ultima prova riuscita in ${took}: entro l’RTO proposto di ${summary.rtoHours} ore.`, tone: 'success' }
    : { text: `Ultima prova riuscita in ${took}: oltre l’RTO proposto di ${summary.rtoHours} ore.`, tone: 'warning' };
}

// ——— Turni della pianificazione ———

/** Segno di un'esecuzione recuperata, con l'ora prevista (dall'API); null se in orario o chiesta a mano. */
export function recoveredText(run: Pick<BackupRunResponse, 'recoveredTurn' | 'scheduledFor'>): string | null {
  return run.recoveredTurn ? `Recuperata: turno delle ${run.recoveredTurn.dailyTime} del ${formatDate(run.scheduledFor)}` : null;
}

export const BACKUP_TURN_STATE: Record<BackupTurnStateValue, Label> = {
  due: { label: 'Dovuto', tone: 'warning' },
  running: { label: 'Copia in corso', tone: 'accent' },
  done: { label: 'Fatto', tone: 'success' },
  failed: { label: 'Non riuscito', tone: 'danger' },
};

const TURN_TEXT: Record<BackupTurnStateValue, string> = {
  due: 'la copia parte quando il worker è in funzione e non c’è un’altra esecuzione in corso.',
  running: 'una copia è in coda o in corso.',
  done: 'la copia c’è.',
  failed: 'la copia non è riuscita e non si ritenta fino al prossimo turno. Puoi chiedere «Copia adesso».',
};

/** Ultimo turno iniziato, in parole; null con la pianificazione spenta. */
export function lastTurnText(summary: Pick<BackupSummaryResponse, 'lastTurn'>): { label: Label; text: string } | null {
  const turn = summary.lastTurn;
  return turn ? { label: BACKUP_TURN_STATE[turn.state], text: `Turno del ${formatDateTime(turn.startsAt)}: ${TURN_TEXT[turn.state]}` } : null;
}

/** Nessun punto da guardare: con una copia dovuta o in corso non si dice che è già recente. */
export function nothingToWatchText(summary: Pick<BackupSummaryResponse, 'lastTurn' | 'lastBackup'>): string {
  const waiting = summary.lastTurn?.state === 'due' || summary.lastTurn?.state === 'running';
  return waiting
    ? 'Niente da guardare per ora: si aspetta la copia dell’ultimo turno.'
    : 'Niente da guardare: copia recente e ripristino provato.';
}

// ——— Filtri dell'elenco ———

export const BACKUP_STATUS_FILTER: Record<BackupRunStatusValue, string> = {
  queued: 'In coda',
  running: 'In corso',
  completed: 'Riuscite',
  failed: 'Non riuscite',
};

export const BACKUP_FILTERS: readonly FilterSpec[] = [
  { param: 'tipo', apiParam: 'kind', values: BACKUP_RUN_KIND_VALUES },
  { param: 'stato', apiParam: 'status', values: BACKUP_RUN_STATUS_VALUES },
];

// ——— Durata e dimensione ———

export function durationText(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// ——— Home e riepilogo di Impostazioni ———

/**
 * Riga di «Da guardare» in Home: solo se c'è qualcosa da guardare (dall'API, mai ricalcolato). Rosso per un'esecuzione
 * non riuscita o una copia oltre l'RPO; il resto arancione. Una copia vecchia a pianificazione spenta si dice sempre, anche
 * accanto alla configurazione che manca.
 */
export function backupWatch(summary: Pick<BackupSummaryResponse, 'attention'>): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  const attention = summary.attention;
  if (attention.length === 0) return null;
  const danger = attention.includes('LAST_RUN_FAILED') || attention.includes('BACKUP_STALE');
  const first = (['LAST_RUN_FAILED', 'BACKUP_STALE'] as const).find((code) => attention.includes(code)) ?? (attention[0] as BackupAttentionValue);
  const shown: BackupAttentionValue[] = first !== 'BACKUP_STALE_UNSCHEDULED' && attention.includes('BACKUP_STALE_UNSCHEDULED') ? [first, 'BACKUP_STALE_UNSCHEDULED'] : [first];
  return {
    title: attention.includes('NOT_CONFIGURED') ? 'Backup da configurare' : 'Backup da guardare',
    detail: shown.map((code) => BACKUP_ATTENTION_TEXT[code]).join(' '),
    tone: danger ? 'danger' : 'warning',
    meta: 'Copia non ancora esterna',
  };
}

const STALE_SHORT: Partial<Record<BackupAttentionValue, string>> = {
  BACKUP_STALE: 'copia vecchia: più di 24 ore con la pianificazione accesa',
  BACKUP_STALE_UNSCHEDULED: `copia vecchia: più di ${BACKUP_UNSCHEDULED_STALE_DAYS_VALUE} giorni con la pianificazione spenta, fanne una o accendi la pianificazione`,
};

/** Riga del riepilogo di Impostazioni. */
export function backupSummaryText(summary: Pick<BackupSummaryResponse, 'connection' | 'lastBackup' | 'lastRestorePassed' | 'attention'>): string {
  const stale = summary.attention.map((code) => STALE_SHORT[code]).find((text) => text !== undefined);
  if (summary.connection.configured !== true) return stale ? `Non configurati; ${stale}` : 'Non configurati: nessuna copia del database';
  const copy = summary.lastBackup ? `ultima copia il ${formatDateTime(summary.lastBackup.finishedAt)}` : 'nessuna copia riuscita';
  const test = summary.lastRestorePassed ? `ripristino provato il ${formatDateTime(summary.lastRestorePassed.finishedAt)}` : 'ripristino mai provato';
  return `${copy[0]?.toUpperCase()}${copy.slice(1)}${stale ? ` (${stale})` : ''}; ${test}; copia non ancora esterna`;
}

// ——— Esiti dopo il ricaricamento (`?esito=`) ———

export const BACKUP_OUTCOMES = {
  'copia-accodata': { tone: 'success', text: 'Copia accodata: la esegue il worker. La pagina si aggiorna da sola.' },
  'prova-accodata': { tone: 'success', text: 'Prova di ripristino accodata: la esegue il worker su un database usa e getta. La pagina si aggiorna da sola.' },
  'gia-in-corso': { tone: 'info', text: 'Una copia o una prova era già in coda o in corso: niente di nuovo è partito. Si fa una cosa alla volta.' },
  'non-configurati': { tone: 'error', text: 'I backup non sono configurati nel worker: niente è partito. I passi da fare sono qui sotto.' },
  'non-provabile': { tone: 'error', text: 'Questa copia non si può provare (non riuscita, o il suo file è stato tolto dalla rotazione): niente è partito.' },
  'impostazioni-salvate': { tone: 'success', text: 'Impostazioni salvate in una versione nuova: valgono dal prossimo giro del worker, entro un minuto. Se la pianificazione è accesa e manca la copia dell’ultimo turno, parte subito.' },
  'impostazioni-in-conflitto': {
    tone: 'error',
    text: 'Le impostazioni erano state cambiate da un’altra parte dopo che le avevi aperte: le tue modifiche non sono state salvate. La pagina mostra ora quelle in vigore.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export type BackupOutcome = keyof typeof BACKUP_OUTCOMES;

export function readBackupOutcome(value: string | string[] | undefined): BackupOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(BACKUP_OUTCOMES, text) ? (text as BackupOutcome) : null;
}

/** Esito di un rifiuto dell'API che chiede di ricaricare la pagina; null per gli altri (restano nel modulo). */
export function backupConflictOutcome(code: string | undefined): BackupOutcome | null {
  switch (code) {
    case 'BACKUP_RUN_PENDING':
      return 'gia-in-corso';
    case 'BACKUP_NOT_CONFIGURED':
      return 'non-configurati';
    case 'BACKUP_NOT_RESTORABLE':
      return 'non-provabile';
    case 'BACKUP_SETTINGS_VERSION_CONFLICT':
      return 'impostazioni-in-conflitto';
    default:
      return null;
  }
}

/** Conferma di «Copia adesso». */
export const BACKUP_CONFIRM = {
  title: 'Fare adesso una copia del database?',
  message:
    'Il worker copia l’intero database con pg_dump, lo cifra con la chiave e lo scrive nella cartella dei backup. Il database resta in uso. Le copie oltre il numero da tenere si tolgono. La copia resta su questa macchina: non è ancora esterna.',
  confirmLabel: 'Copia adesso',
};

/** Conferma di «Prova il ripristino». */
export const RESTORE_TEST_CONFIRM = {
  title: 'Provare il ripristino di questa copia?',
  message: `${RESTORE_TEST_NOTE} Il database in uso non si tocca.`,
  confirmLabel: 'Prova il ripristino',
};

/** Conferma delle impostazioni: una versione nuova, i valori proposti non sono mai applicati da soli. */
export const SETTINGS_CONFIRM = {
  title: 'Salvare una versione nuova delle impostazioni?',
  message:
    'Accesa, la pianificazione fa una copia al giorno all’ora scelta (fuso di Roma) e la prova di ripristino ogni quanti giorni indichi; spenta, solo copie a mano. Se dall’ultima volta che è passata quell’ora non c’è una copia riuscita, la copia parte subito dopo il salvataggio, senza aspettare domani; poi, se è dovuta, la prova di ripristino. La versione di prima resta nella storia.',
  confirmLabel: 'Salva',
};
