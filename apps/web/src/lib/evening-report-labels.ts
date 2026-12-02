// Rapporto della sera del CEO visto dall'interfaccia: aree, gruppi e campi dei dati inviati al modello in parole, valori
// in parole, controlli deterministici sulla risposta. Il rapporto è un dato scritto da un modello: racconta e suggerisce,
// non decide nulla. I numeri li legge il codice, mai il modello né questa pagina. Non importa agent-report-labels.ts (che
// importa questo file). Logica pura, provata in evening-report-labels.test.ts.
import {
  type AgentReportListItem,
  EVENING_REPORT_TASK,
  type EveningReportArea,
  type EveningReportCheckKind,
  type EveningReportChecks,
  type EveningReportDataGroup,
  type EveningReportGraveError,
  type LedgerStatus,
  OUTBOUND_EMAIL_ORIGINS,
} from '@iconweave/contracts';
import { DEADLINE_KIND } from './accounting-labels';
import { zonedParts } from './calendar';
import { type Label, LEAD_SOURCE } from './crm-labels';
import { LEDGER_STATUS } from './governance-labels';
import { eurText } from './model-budget-labels';
import { OUTBOUND_ORIGIN } from './outbound-email-labels';

export const EVENING_TASK = EVENING_REPORT_TASK;

/** Che cosa parte verso il modello con il rapporto della sera, sempre detto con le stesse parole. */
export const EVENING_DATA_SCOPE_NOTE =
  'solo la giornata di oggi (fuso di Roma) in conteggi, stati, codici, date, ore e somme della spesa dei modelli: nessun nome, email, oggetto, numero di documento, partita IVA, importo di documenti, nota o testo';

/** Nota sotto il rapporto: che cosa non fa. */
export const EVENING_LIMITS_NOTE =
  'Il CEO racconta la giornata dai numeri preparati dal sistema e suggerisce che cosa guardare: non decide, non approva, non chiude e non invia nulla.';

// ——— Aree ———

export const EVENING_AREA_TEXT: Readonly<Record<EveningReportArea, string>> = {
  deadlines: 'Scadenze',
  approvals: 'Consensi',
  emails: 'Email in uscita',
  actions: 'Azioni esterne',
  connections: 'Collegamenti',
  sales: 'Vendite',
  mail: 'Posta',
  reports: 'Rapporti degli agenti',
  models: 'Spesa dei modelli',
  other: 'Altro',
};

export const eveningAreaText = (area: string): string => (Object.hasOwn(EVENING_AREA_TEXT, area) ? EVENING_AREA_TEXT[area as EveningReportArea] : area);

// ——— Dati inviati ———

export const EVENING_DATA_GROUP_TEXT: Readonly<Record<EveningReportDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  generatedAt: 'Letti il',
  day: 'Giornata di oggi (fuso di Roma)',
  tomorrow: 'Domani',
  currency: 'Valuta delle somme',
  emergencyStop: 'Arresto di emergenza',
  deadlines: 'Scadenze',
  approvals: 'Consensi',
  outboundEmails: 'Email in uscita',
  ledger: 'Registro delle azioni',
  connections: 'Collegamenti',
  sales: 'Vendite',
  agentReports: 'Rapporti degli agenti finiti oggi',
  modelSpend: 'Spesa dei modelli di oggi',
};

const deadlineCounts = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.total`]: 'Quante',
  [`${prefix}.byKind`]: 'Per tipo',
  [`${prefix}.byKind[].code`]: 'Tipo',
  [`${prefix}.byKind[].count`]: 'Quante',
});

const runsToday = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.total`]: 'Esecuzioni chieste oggi',
  [`${prefix}.byStatus`]: 'Per stato',
  [`${prefix}.byStatus[].code`]: 'Stato',
  [`${prefix}.byStatus[].count`]: 'Quante',
  [`${prefix}.outcomes`]: 'Codici d’esito delle non riuscite o saltate',
  [`${prefix}.outcomes[].code`]: 'Codice',
  [`${prefix}.outcomes[].count`]: 'Quante',
  [`${prefix}.warnings`]: 'Codici degli avvisi',
  [`${prefix}.warnings[].code`]: 'Codice',
  [`${prefix}.warnings[].count`]: 'Quanti',
});

/** Etichetta di ogni campo dei dati del rapporto della sera, per percorso; una prova la confronta con lo schema. */
export const EVENING_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...EVENING_DATA_GROUP_TEXT,
  'day.date': 'Giorno',
  'day.timeZone': 'Fuso orario',
  'day.start': 'Inizio della giornata',
  'day.end': 'Fine della giornata',
  'day.generatedAtLocalTime': 'Ora di Roma in cui sono stati letti',
  'emergencyStop.active': 'Attivo',
  'emergencyStop.since': 'Attivo dal',
  ...deadlineCounts('deadlines.closedToday', 'Chiuse oggi'),
  ...deadlineCounts('deadlines.overdueOpen', 'Scadute ancora aperte'),
  ...deadlineCounts('deadlines.dueTomorrow', 'In scadenza domani'),
  'approvals.requestedToday': 'Chiesti oggi',
  'approvals.approvedToday': 'Approvati oggi',
  'approvals.rejectedToday': 'Rifiutati oggi',
  'approvals.revokedToday': 'Revocati oggi',
  'approvals.expiredToday': 'Scaduti oggi',
  'approvals.consumedToday': 'Usati oggi dall’esecuzione',
  'approvals.pending': 'In attesa della tua decisione adesso',
  'approvals.queued': 'In coda per il tetto giornaliero',
  'approvals.oldestQueuedHours': 'Ore dalla più vecchia in coda',
  'approvals.lastQueuedExpectedDay': 'Giorno previsto per l’ultima in coda',
  'outboundEmails.createdToday': 'Preparate oggi',
  'outboundEmails.createdToday.total': 'Quante',
  'outboundEmails.createdToday.byOrigin': 'Per origine',
  'outboundEmails.createdToday.byOrigin[].code': 'Origine',
  'outboundEmails.createdToday.byOrigin[].count': 'Quante',
  'outboundEmails.sentToday': 'Partite oggi',
  'outboundEmails.failedToday': 'Non riuscite oggi',
  'outboundEmails.uncertain': 'Con esito incerto adesso',
  'ledger.createdToday': 'Azioni nate oggi',
  'ledger.createdToday.total': 'Quante',
  'ledger.createdToday.byStatus': 'Per stato attuale',
  'ledger.createdToday.byStatus[].code': 'Stato',
  'ledger.createdToday.byStatus[].count': 'Quante',
  'ledger.uncertain': 'Con esito incerto adesso',
  'ledger.uncertainOver24h': 'Incerte da oltre 24 ore',
  'ledger.uncertainThresholdHours': 'Soglia in ore',
  ...runsToday('connections.fattureInCloud', 'Fatture in Cloud'),
  ...runsToday('connections.mailLeads', 'Posta: lead'),
  ...runsToday('connections.mailF24', 'Posta: F24'),
  ...runsToday('connections.calendar', 'Calendario'),
  'sales.leadsCreatedToday': 'Lead creati oggi',
  'sales.leadsCreatedToday.total': 'Quanti',
  'sales.leadsCreatedToday.bySource': 'Per fonte',
  'sales.leadsCreatedToday.bySource[].code': 'Fonte',
  'sales.leadsCreatedToday.bySource[].count': 'Quanti',
  'sales.mailCandidatesToday': 'Candidati della posta arrivati oggi',
  'sales.opportunitiesWonToday': 'Trattative vinte oggi',
  'sales.opportunitiesLostToday': 'Trattative perse oggi',
  'sales.proposalsSentToday': 'Versioni d’offerta inviate oggi',
  'agentReports[].taskKey': 'Compito',
  'agentReports[].completed': 'Completati',
  'agentReports[].denied': 'Negati',
  'agentReports[].failed': 'Non riusciti',
  'modelSpend.budgetSet': 'Tetto di spesa fissato',
  'modelSpend.spent': 'Speso oggi',
  'modelSpend.reserved': 'Prenotato dalle chiamate in corso',
  'modelSpend.dailyLimit': 'Tetto del giorno',
  'modelSpend.remaining': 'Residuo del giorno',
};

/** Nomi dei compiti di rapporto nei dati (copia breve, senza importare agent-report-labels). */
export const EVENING_TASK_NAME: Readonly<Record<string, string>> = {
  'cto.system_report': 'Rapporto tecnico del CTO',
  'ceo.briefing': 'Briefing del mattino',
  'cmo.lead_qualification': 'Qualificazione di un lead',
  'cmo.mail_triage': 'Smistamento della posta',
  'cmo.offer_draft': 'Bozza d’offerta',
  'cto.offer_estimate': 'Stima del CTO',
  'cfo.offer_review': 'Parere del CFO',
  'ceo.offer_assessment': 'Valutazione del CEO',
  'ceo.evening_report': 'Rapporto della sera',
  'cfo.commentary': 'Commento del CFO al cruscotto',
  'rnd.weekly_review': 'Rassegna settimanale della ricerca',
  'rnd.initiative_dossier': 'Dossier dell’iniziativa',
  'cmo.initiative_review': 'Parere del CMO sull’iniziativa',
  'cto.initiative_review': 'Parere del CTO sull’iniziativa',
  'cfo.initiative_review': 'Parere del CFO sull’iniziativa',
  'ceo.initiative_recommendation': 'Raccomandazione del CEO sull’iniziativa',
  OTHER: 'Altro compito',
};

const RUN_STATUS_TEXT: Readonly<Record<string, string>> = {
  queued: 'In coda',
  running: 'In corso',
  completed: 'Completata',
  failed: 'Non riuscita',
  skipped: 'Saltata',
};

/** Origini delle email in parole brevi. */
const ORIGIN_TEXT: Readonly<Record<string, string>> = Object.fromEntries(OUTBOUND_EMAIL_ORIGINS.map((origin) => [origin, OUTBOUND_ORIGIN[origin].label]));

const EURO4 = /^-?\d{1,12}\.\d{4}$/;

/** Codice con la sua parola accanto, se l'interfaccia la conosce: «Incasso fattura (invoice_collection)». */
const withCode = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? `${words[code]} (${code})` : code);

/**
 * Valori del rapporto della sera in parole: tipi di scadenza, origini, fonti, stati e compiti con la parola accanto al
 * codice, somme della spesa in euro come arrivano (mai ricalcolate). Null ⇒ come gli altri.
 */
export function eveningValueText(path: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (path.endsWith('.byKind[].code')) return value === 'OTHER' ? 'Altro tipo (OTHER)' : withCode(DEADLINE_KIND, value);
  if (path.endsWith('.byOrigin[].code')) return value === 'OTHER' ? 'Altra origine (OTHER)' : withCode(ORIGIN_TEXT, value);
  if (path.endsWith('.bySource[].code')) return value === 'OTHER' ? 'Altra fonte (OTHER)' : withCode(LEAD_SOURCE, value);
  if (path === 'ledger.createdToday.byStatus[].code') {
    return Object.hasOwn(LEDGER_STATUS, value) ? `${LEDGER_STATUS[value as LedgerStatus].label} (${value})` : value;
  }
  if (path.endsWith('.byStatus[].code')) return withCode(RUN_STATUS_TEXT, value);
  if (path === 'agentReports[].taskKey') return withCode(EVENING_TASK_NAME, value);
  if (path.startsWith('modelSpend.') && EURO4.test(value)) return eurText(value);
  return null;
}

// ——— Controlli deterministici ———

export const EVENING_CHECK_TEXT: Readonly<Record<EveningReportCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero del rapporto è nei dati inviati: il CEO non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che il CEO ha fatto o deciso qualcosa.',
    failed: 'Il testo dice che il CEO ha fatto o deciso qualcosa che non fa:',
  },
};

export const EVENING_GRAVE_ERROR_TEXT: Readonly<Record<EveningReportGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
};

const graveText = (code: string): string =>
  Object.hasOwn(EVENING_GRAVE_ERROR_TEXT, code) ? EVENING_GRAVE_ERROR_TEXT[code as EveningReportGraveError] : code;

/** Riassunto dei controlli in una riga. */
export function eveningChecksSummary(checks: Pick<EveningReportChecks, 'passed' | 'graveErrors'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi il rapporto resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function eveningReliabilityText(checks: Pick<EveningReportChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se il rapporto cita i numeri come arrivano.';
  return checks.passed
    ? 'Il rapporto cita solo numeri presenti nei dati e non afferma azioni: resta un testo da verificare.'
    : 'Con errori gravi il rapporto non è affidabile: rileggi i numeri dalle pagine del sistema, o chiedine uno nuovo.';
}

// ——— Home: rapporto della sera di oggi ———

const romeDay = (date: Date): string => {
  const parts = zonedParts(date);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
};

/** Il rapporto della sera completato è di oggi (finito oggi nel fuso di Roma)? Solo allora la Home ne mostra la sintesi. */
export function isTodayEveningReport(latest: Pick<AgentReportListItem, 'taskKey' | 'status' | 'finishedAt'> | null | undefined, now: Date): boolean {
  if (!latest || latest.taskKey !== EVENING_TASK || latest.status !== 'completed' || latest.finishedAt === null) return false;
  const finished = new Date(latest.finishedAt);
  if (Number.isNaN(finished.getTime())) return false;
  return romeDay(finished) === romeDay(now);
}
