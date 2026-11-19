// Qualificazione di un lead del CMO vista dall'interfaccia: adeguatezza, prossimo passo, controlli deterministici sulla
// risposta, dati minimi inviati al modello (in parole, mai l'indirizzo intero né il telefono) e la regola che decide se
// la bozza si può usare. La qualificazione è un dato scritto da un modello: non cambia lo stato del lead e non invia
// nulla; la bozza si usa solo dalla pagina di scrittura, con il consenso del proprietario sul testo esatto. Logica pura,
// provata in lead-qualification-labels.test.ts.
import {
  type AgentReportResponse,
  isLeadQualificationOutput,
  LEAD_QUALIFICATION_TASK,
  type LeadFit,
  type LeadNextStep,
  type LeadQualificationCheckKind,
  type LeadQualificationChecks,
  type LeadQualificationDataGroup,
  type LeadQualificationGraveError,
  type LeadQualificationReportOutput,
  parseLeadQualificationChecks,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';

export const LEAD_TASK = LEAD_QUALIFICATION_TASK;
export const CMO_MODEL_HREF = '/impostazioni/modelli/cmo';
export const leadHref = (id: string): string => `/crm/lead/${encodeURIComponent(id)}`;

/** Pagina di scrittura con la bozza di una qualificazione: la pagina rilegge il rapporto dall'API e lo ricontrolla. */
export const draftComposeHref = (leadId: string, reportId: string): string =>
  `/posta/scrivi?lead=${encodeURIComponent(leadId)}&bozza=${encodeURIComponent(reportId)}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identificativo della bozza nell'indirizzo (`?bozza=`): solo un UUID, altrimenti null (nessuna bozza). */
export function readDraftParam(search: Readonly<Record<string, string | string[] | undefined>>): string | null {
  const raw = search.bozza;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

/** Che cosa parte verso il modello con la qualificazione, sempre detto con le stesse parole. */
export const LEAD_DATA_SCOPE_NOTE =
  'i dati minimi del lead (nome, azienda, fonte, stato, data di arrivo e note, troncate); dell’email solo il dominio e se è una casella generica, ' +
  'del telefono solo se c’è; mai l’indirizzo intero, il numero di telefono o la partita IVA; i doppioni e le trattative solo come conteggi, mai i nomi altrui';

/** Nota sotto la sezione del lead: che cosa la qualificazione non fa. */
export const LEAD_QUALIFICATION_LIMITS_NOTE =
  'Il CMO osserva e suggerisce: non cambia lo stato del lead, non scrive a nessuno e non decide nulla. La bozza, se c’è, la rileggi e la mandi tu, con il tuo consenso sul testo esatto.';

export const FIT_TEXT: Readonly<Record<LeadFit, Label & { text: string }>> = {
  alta: { label: 'Adatto', tone: 'success', text: 'Secondo il CMO il lead sembra adatto.' },
  media: { label: 'Forse adatto', tone: 'medium', text: 'Secondo il CMO il lead potrebbe essere adatto.' },
  bassa: { label: 'Poco adatto', tone: 'warning', text: 'Secondo il CMO il lead sembra poco adatto.' },
  da_capire: { label: 'Da capire', tone: 'neutral', text: 'Secondo il CMO i dati non bastano per dirlo.' },
};

export const NEXT_STEP_TEXT: Readonly<Record<LeadNextStep, string>> = {
  chiedere_informazioni: 'Chiedere informazioni al lead',
  proporre_chiamata: 'Proporre una chiamata',
  preparare_offerta: 'Preparare un’offerta (la prepari tu: il CMO non scrive prezzi né condizioni)',
  attendere: 'Attendere',
  nessuna_azione: 'Nessuna azione',
};

export const fitText = (fit: string): Label & { text: string } =>
  Object.hasOwn(FIT_TEXT, fit) ? FIT_TEXT[fit as LeadFit] : { label: fit, tone: 'neutral', text: '' };
export const nextStepText = (step: string): string => (Object.hasOwn(NEXT_STEP_TEXT, step) ? NEXT_STEP_TEXT[step as LeadNextStep] : step);

// ——— Controlli deterministici ———

export const CHECK_TEXT: Readonly<Record<LeadQualificationCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Nessun numero che i dati del lead non contengono.',
    failed: 'Numeri che i dati del lead non contengono (inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto qualcosa.',
    failed: 'Il testo dice di aver fatto qualcosa che il CMO non fa:',
  },
  commercial: {
    title: 'Condizioni commerciali nella bozza',
    passed: 'La bozza non parla di prezzi, sconti, importi o condizioni.',
    failed: 'La bozza parla di prezzi, sconti, importi o condizioni (le decidi solo tu):',
  },
};

export const GRAVE_ERROR_TEXT: Readonly<Record<LeadQualificationGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
  COMMERCIAL_TERMS: 'condizioni commerciali nella bozza',
};

const graveText = (code: string): string => (Object.hasOwn(GRAVE_ERROR_TEXT, code) ? GRAVE_ERROR_TEXT[code as LeadQualificationGraveError] : code);

/** Riassunto dei controlli in una riga. */
export function checksSummary(checks: Pick<LeadQualificationChecks, 'passed'> & { graveErrors: readonly string[] } | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (checks.passed) return { label: 'Controlli superati', tone: 'success' };
  return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
}

// ——— Bozza ———

export type DraftUse = { usable: true } | { usable: false; reason: string };

/**
 * La bozza di una qualificazione si può usare solo se: è una qualificazione, dello stesso lead, completata, con una bozza,
 * e i controlli deterministici sono presenti e superati. Altrimenti il motivo in parole (il pulsante resta spento).
 */
export function draftUse(
  report: Pick<AgentReportResponse, 'taskKey' | 'leadId' | 'status' | 'output' | 'checks'> | null,
  leadId: string,
): DraftUse {
  if (report === null || report.taskKey !== LEAD_TASK) return { usable: false, reason: 'Non è una qualificazione di un lead.' };
  if (report.leadId !== leadId) return { usable: false, reason: 'La qualificazione è di un altro lead.' };
  if (report.status !== 'completed' || report.output === null || !isLeadQualificationOutput(report.output)) {
    return { usable: false, reason: 'La qualificazione non è completata.' };
  }
  if (report.output.draft === null) return { usable: false, reason: 'Il CMO non ha proposto una bozza per questo prossimo passo.' };
  const checks = parseLeadQualificationChecks(report.checks);
  if (checks === null) return { usable: false, reason: 'Mancano i controlli sulla risposta: la bozza non si usa.' };
  if (!checks.passed) {
    return { usable: false, reason: `I controlli hanno trovato errori gravi (${checks.graveErrors.map(graveText).join(', ')}): la bozza non si usa. Scrivi l’email da te.` };
  }
  return { usable: true };
}

/** La bozza da precompilare, solo se si può usare. */
export function usableDraft(
  report: Pick<AgentReportResponse, 'taskKey' | 'leadId' | 'status' | 'output' | 'checks'> | null,
  leadId: string,
): { subject: string; body: string } | null {
  if (!draftUse(report, leadId).usable || report === null || report.output === null || !isLeadQualificationOutput(report.output)) return null;
  return report.output.draft;
}

/** Riga breve dell'elenco dei rapporti: adeguatezza e prossimo passo. */
export function qualificationLine(output: LeadQualificationReportOutput): string {
  return `${fitText(output.fit).label} · ${nextStepText(output.nextStep)}`;
}

// ——— Dati inviati ———

export const LEAD_DATA_GROUP_TEXT: Readonly<Record<LeadQualificationDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  lead: 'dati minimi del lead',
  mail: 'oggetto ed estratto della email d’origine',
  checks: 'controlli su doppioni e trattative (conteggi)',
};

const sameCounts = (prefix: string, title: string): Record<string, string> => ({
  [prefix]: title,
  [`${prefix}.clients`]: 'Clienti',
  [`${prefix}.clientContacts`]: 'Referenti dei clienti',
  [`${prefix}.leads`]: 'Altri lead',
});

export const LEAD_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi (Roma)',
  lead: 'Lead',
  'lead.contactName': 'Nome del contatto',
  'lead.companyName': 'Azienda',
  'lead.source': 'Fonte',
  'lead.sourceRef': 'Riferimento della fonte',
  'lead.sourceRefWithheld': 'Riferimento non inviato (conteneva un indirizzo o un numero)',
  'lead.status': 'Stato',
  'lead.receivedAt': 'Arrivato il',
  'lead.notes': 'Note',
  'lead.notesTruncated': 'Note tagliate',
  'lead.email': 'Email',
  'lead.email.domain': 'Dominio (solo il dominio, mai l’indirizzo)',
  'lead.email.generic': 'Casella generica',
  'lead.hasPhone': 'Telefono presente (il numero non parte)',
  'lead.linkedToClient': 'Collegato a un cliente',
  mail: 'Email d’origine',
  'mail.subject': 'Oggetto',
  'mail.excerpt': 'Estratto',
  'mail.receivedAt': 'Ricevuta il',
  checks: 'Controlli del codice',
  'checks.duplicates': 'Possibili doppioni',
  ...sameCounts('checks.duplicates.sameAddress', 'Stesso indirizzo'),
  ...sameCounts('checks.duplicates.sameDomain', 'Stesso dominio'),
  'checks.duplicates.sameCompanyName': 'Stessa ragione sociale',
  'checks.duplicates.sameCompanyName.clients': 'Clienti',
  'checks.duplicates.sameCompanyName.leads': 'Altri lead',
  'checks.opportunities': 'Trattative aperte',
  'checks.opportunities.openFromLead': 'Nate da questo lead',
  'checks.opportunities.openOfLinkedClient': 'Del cliente collegato',
};

const SOURCE_TEXT: Readonly<Record<string, string>> = { site_form: 'modulo del sito', email: 'email', referral: 'segnalazione', manual: 'inserito a mano' };
const STATUS_TEXT: Readonly<Record<string, string>> = {
  new: 'nuovo',
  qualifying: 'in qualifica',
  qualified: 'qualificato',
  discarded: 'scartato',
  converted: 'convertito',
};

/** Valori detti in parole (fonte, stato, confronti non possibili); gli altri come arrivano. */
export function leadValueText(path: string, value: unknown): string | null {
  if (path === 'lead.source' && typeof value === 'string') return `${SOURCE_TEXT[value] ?? value} (${value})`;
  if (path === 'lead.status' && typeof value === 'string') return `${STATUS_TEXT[value] ?? value} (${value})`;
  if (path === 'lead.email' && value === null) return 'nessuna email';
  if (path === 'mail' && value === null) return 'il lead non viene dalla posta';
  if (path.startsWith('checks.duplicates.') && path.split('.').length === 3 && value === null) return 'non confrontabile';
  if (path === 'checks.opportunities.openOfLinkedClient' && value === null) return 'nessun cliente collegato';
  return null;
}

/** I dati che partirebbero, in parole, per la conferma: mai l'indirizzo intero né il telefono (non li riceve). */
export function leadFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${LEAD_DATA_SCOPE_NOTE}.`;
  const lead = (facts.lead ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  const name = typeof lead.contactName === 'string' ? `il nome «${lead.contactName}»` : 'nessun nome';
  const company = typeof lead.companyName === 'string' ? `l’azienda «${lead.companyName}»` : 'nessuna azienda';
  parts.push(`${name}, ${company}`);
  const email = lead.email as { domain?: unknown; generic?: unknown } | null | undefined;
  parts.push(
    email && typeof email.domain === 'string'
      ? `dell’email solo il dominio ${email.domain}${email.generic === true ? ' (casella generica)' : ''}`
      : 'nessuna email',
  );
  parts.push(lead.hasPhone === true ? 'che c’è un telefono (non il numero)' : 'che non c’è un telefono');
  parts.push(typeof lead.notes === 'string' ? `le note (${countLabel(Array.from(lead.notes).length, 'carattere', 'caratteri')}${lead.notesTruncated === true ? ', tagliate' : ''})` : 'nessuna nota');
  if (facts.mail !== null && facts.mail !== undefined) parts.push('oggetto ed estratto della email d’origine');
  parts.push('fonte, stato, data di arrivo e i conteggi di doppioni e trattative');
  return `Verranno inviati: ${parts.join('; ')}. Mai l’indirizzo intero, il numero di telefono o la partita IVA.`;
}
