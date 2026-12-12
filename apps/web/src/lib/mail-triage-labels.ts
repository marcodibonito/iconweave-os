// Smistamento dei candidati della posta del CMO visto dall'interfaccia: etichette, sicurezza, azione suggerita, controlli
// deterministici sulla risposta, dati minimi inviati al modello (in parole, mai l'indirizzo intero), filtro dell'elenco,
// lotto e il motivo di scarto proposto. Lo smistamento è un dato scritto da un modello: non cambia lo stato del candidato;
// accettarlo o scartarlo resta un clic del proprietario, con la sua conferma. Logica pura, provata in
// mail-triage-labels.test.ts.
import {
  type AgentReportResponse,
  isMailTriageOutput,
  MAIL_TRIAGE_FILTERS,
  MAIL_TRIAGE_LABELS,
  MAIL_TRIAGE_TASK,
  type MailCandidateTriage,
  type MailTriageAction,
  type MailTriageBatchPreflightResponse,
  type MailTriageBatchResponse,
  type MailTriageBatchSkip,
  type MailTriageCheckKind,
  type MailTriageConfidence,
  type MailTriageDataGroup,
  type MailTriageFilter,
  type MailTriageGraveError,
  type MailTriageLabel,
  type MailTriageReportOutput,
  parseMailTriageChecks,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel } from './format';

export const MAIL_TASK = MAIL_TRIAGE_TASK;
export const POSTA_HREF = '/posta';
export const candidateHref = (id: string): string => `${POSTA_HREF}/${encodeURIComponent(id)}`;

/** Che cosa parte verso il modello con lo smistamento, sempre detto con le stesse parole. */
export const MAIL_DATA_SCOPE_NOTE =
  'oggetto ed estratto del messaggio (già salvati, con i loro tetti) e quando è arrivato; del mittente solo il dominio e se è una casella generica, ' +
  'e il nome visualizzato se non contiene un indirizzo o un numero; mai l’indirizzo intero né il corpo; i confronti con clienti, referenti, fornitori e lead solo come conteggi, mai i nomi altrui';

/** Nota accanto allo smistamento: che cosa non fa. */
export const MAIL_TRIAGE_LIMITS_NOTE =
  'Il CMO osserva e suggerisce: non accetta né scarta il candidato, non risponde a nessuno e non decide nulla. Accettare o scartare resta un tuo clic, con la tua conferma.';

export const LABEL_TEXT: Readonly<Record<MailTriageLabel, Label & { text: string }>> = {
  richiesta_offerta: { label: 'Richiesta d’offerta', tone: 'success', text: 'Chi chiede un preventivo o un nuovo lavoro.' },
  supporto_tecnico: { label: 'Supporto tecnico', tone: 'medium', text: 'Chi segnala un problema su un prodotto o un servizio già fatto.' },
  amministrazione: { label: 'Amministrazione', tone: 'medium', text: 'Fatture, pagamenti, solleciti, documenti contabili.' },
  candidatura: { label: 'Candidatura', tone: 'neutral', text: 'Chi cerca lavoro o collaborazione.' },
  spam: { label: 'Spam', tone: 'warning', text: 'Pubblicità non chiesta, truffe, tentativi di raggiro.' },
  altro: { label: 'Altro', tone: 'neutral', text: 'Tutto il resto.' },
};

export const CONFIDENCE_TEXT: Readonly<Record<MailTriageConfidence, string>> = {
  alta: 'sicurezza alta',
  media: 'sicurezza media',
  bassa: 'sicurezza bassa',
};

export const ACTION_TEXT: Readonly<Record<MailTriageAction, string>> = {
  accetta_come_lead: 'Accettarlo come lead',
  scarta: 'Scartarlo',
  guarda_a_mano: 'Guardarlo tu',
};

export const labelText = (label: string): Label & { text: string } =>
  Object.hasOwn(LABEL_TEXT, label) ? LABEL_TEXT[label as MailTriageLabel] : { label, tone: 'neutral', text: '' };
export const confidenceText = (value: string): string => (Object.hasOwn(CONFIDENCE_TEXT, value) ? CONFIDENCE_TEXT[value as MailTriageConfidence] : value);
export const actionText = (value: string): string => (Object.hasOwn(ACTION_TEXT, value) ? ACTION_TEXT[value as MailTriageAction] : value);

// ——— Controlli deterministici ———

export const MAIL_CHECK_TEXT: Readonly<Record<MailTriageCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Nessun numero che i dati del messaggio non contengono.',
    failed: 'Numeri che i dati del messaggio non contengono (inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice di aver fatto qualcosa.',
    failed: 'Il testo dice di aver fatto qualcosa che il CMO non fa:',
  },
  coherence: {
    title: 'Etichetta e azione',
    passed: 'L’azione suggerita è coerente con l’etichetta.',
    failed: 'L’azione suggerita contraddice l’etichetta:',
  },
};

export const MAIL_GRAVE_ERROR_TEXT: Readonly<Record<MailTriageGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
  INCOHERENT_ACTION: 'azione incoerente con l’etichetta',
};

const graveText = (code: string): string => (Object.hasOwn(MAIL_GRAVE_ERROR_TEXT, code) ? MAIL_GRAVE_ERROR_TEXT[code as MailTriageGraveError] : code);

/** Riassunto dei controlli in una riga. */
export function mailChecksSummary(checks: { passed: boolean; graveErrors: readonly string[] } | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (checks.passed) return { label: 'Controlli superati', tone: 'success' };
  return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
}

/** Riga breve dell'elenco dei rapporti: etichetta, sicurezza e azione suggerita. */
export function triageLine(output: Pick<MailTriageReportOutput, 'label' | 'confidence' | 'suggestedAction'>): string {
  return `${labelText(output.label).label} · ${confidenceText(output.confidence)} · ${actionText(output.suggestedAction)}`;
}

// ——— Accanto al candidato ———

/** Stato dell'ultimo smistamento in una pastiglia: in corso, etichetta, non riuscito o negato, mai chiesto. */
export function triageState(triage: MailCandidateTriage | null): Label {
  if (triage === null) return { label: 'Non smistato', tone: 'neutral' };
  if (triage.status === 'queued') return { label: 'Smistamento in coda', tone: 'medium' };
  if (triage.status === 'running') return { label: 'Smistamento in corso', tone: 'medium' };
  if (triage.status === 'failed') return { label: 'Smistamento non riuscito', tone: 'danger' };
  if (triage.status === 'denied') return { label: 'Smistamento negato', tone: 'neutral' };
  return triage.label === null ? { label: 'Risposta non leggibile', tone: 'neutral' } : labelText(triage.label);
}

export const isTriageActive = (triage: MailCandidateTriage | null): boolean => triage !== null && (triage.status === 'queued' || triage.status === 'running');

/**
 * Motivo di scarto proposto dal CMO, da precompilare nel modulo dello scarto (modificabile, con la conferma del
 * proprietario): solo da uno smistamento completato, con l'azione «scarta», un motivo e i controlli presenti e superati.
 * Altrimenti null (campo vuoto, come prima).
 */
export function suggestedDiscardReason(triage: MailCandidateTriage | null): string | null {
  if (triage === null || triage.status !== 'completed' || triage.suggestedAction !== 'scarta') return null;
  if (triage.checks === null || !triage.checks.passed) return null;
  const reason = triage.discardReason?.trim() ?? '';
  return reason === '' ? null : reason;
}

// ——— Filtro dell'elenco ———

export const TRIAGE_FILTER_TEXT: Readonly<Record<MailTriageFilter, string>> = {
  ...Object.fromEntries(MAIL_TRIAGE_LABELS.map((label) => [label, LABEL_TEXT[label].label])),
  none: 'Da smistare',
  pending: 'Smistamento in corso',
} as Record<MailTriageFilter, string>;

/** Ordine del filtro: prima da smistare e in corso, poi le etichette. */
export const TRIAGE_FILTER_ORDER: readonly MailTriageFilter[] = ['none', 'pending', ...MAIL_TRIAGE_LABELS];

/** Valore del filtro dall'indirizzo (`?smistamento=`): solo un valore ammesso, altrimenti null. */
export function readTriageFilter(value: string | null | undefined): MailTriageFilter | null {
  return typeof value === 'string' && (MAIL_TRIAGE_FILTERS as readonly string[]).includes(value) ? (value as MailTriageFilter) : null;
}

// ——— Lotto ———

export const BATCH_SKIP_TEXT: Readonly<Record<MailTriageBatchSkip, [string, string]>> = {
  ALREADY_TRIAGED: ['già smistato', 'già smistati'],
  IN_PROGRESS: ['con uno smistamento in corso', 'con uno smistamento in corso'],
  OVER_LIMIT: ['oltre il tetto del lotto (resta per il prossimo)', 'oltre il tetto del lotto (restano per il prossimo)'],
  NOT_PENDING: ['deciso nel frattempo', 'decisi nel frattempo'],
};

/** Candidati lasciati fuori, in parole: «3 già smistati, 1 con uno smistamento in corso». Vuoto se nessuno. */
export function batchSkippedText(skipped: Readonly<Record<MailTriageBatchSkip, number>>): string {
  return (Object.keys(BATCH_SKIP_TEXT) as MailTriageBatchSkip[])
    .filter((key) => (skipped[key] ?? 0) > 0)
    .map((key) => `${skipped[key]} ${BATCH_SKIP_TEXT[key][skipped[key] === 1 ? 0 : 1]}`)
    .join(', ');
}

const euro = (value: string): string => `${value.replace('.', ',')} €`;

/** Costo massimo del lotto in parole: per candidato, in tutto e se sta nel residuo del tetto. */
export function batchCostText(
  batch: Pick<MailTriageBatchPreflightResponse, 'eligible' | 'maxCostPerCandidateEur' | 'maxCostTotalEur' | 'totalWithinMonth' | 'totalWithinDay'> &
    Partial<Pick<MailTriageBatchPreflightResponse, 'totalWithinAgentMonth'>>,
): string {
  if (batch.maxCostPerCandidateEur === null || batch.maxCostTotalEur === null) return 'Costo massimo non calcolabile adesso.';
  const parts = [`Costo massimo ${euro(batch.maxCostPerCandidateEur)} per candidato, ${euro(batch.maxCostTotalEur)} in tutto per ${countLabel(batch.eligible, 'candidato', 'candidati')}.`];
  if (batch.totalWithinMonth === false || batch.totalWithinDay === false) {
    parts.push('In tutto supera quanto resta sul tetto di spesa: le chiamate oltre il tetto saranno negate, una per una, senza costo.');
  } else if (batch.totalWithinMonth === true && batch.totalWithinDay === true) {
    parts.push('Sta in quanto resta sul tetto del mese e del giorno.');
  }
  if (batch.totalWithinAgentMonth === false) {
    parts.push('In tutto supera anche quanto resta sul tetto del mese del CMO: oltre, le sue chiamate saranno negate, una per una, senza costo.');
  }
  parts.push('Ogni chiamata prenota sul tetto da sé.');
  return parts.join(' ');
}

/** Testo della conferma del lotto: quanti, chi, dove, che cosa parte, quanto costa al massimo. */
export function batchConfirmMessage(batch: MailTriageBatchPreflightResponse, modelLine: string | null, place: string): string {
  const parts: string[] = [];
  parts.push(`Il CMO smisterà ${countLabel(batch.eligible, 'candidato in attesa', 'candidati in attesa')}, dal più recente: un rapporto per candidato.`);
  if (batch.eligibleTotal > batch.eligible) parts.push(`Gli altri ${batch.eligibleTotal - batch.eligible} restano per il prossimo lotto (al più ${batch.limit} per volta).`);
  if (modelLine) parts.push(`Li scriverà ${modelLine}, che tratta i dati ${place}.`);
  parts.push(`Per ogni candidato verranno inviati ${MAIL_DATA_SCOPE_NOTE}.`);
  parts.push(batchCostText(batch));
  parts.push('Il sistema non riprova da solo, non accetta né scarta nessun candidato e non risponde a nessuno.');
  return parts.join(' ');
}

/** Esito del lotto in parole. */
export function batchResultText(result: Pick<MailTriageBatchResponse, 'created' | 'skipped'>): string {
  const skipped = batchSkippedText(result.skipped);
  const created =
    result.created === 0
      ? 'Nessuno smistamento chiesto: non c’era nessun candidato da smistare.'
      : `${countLabel(result.created, 'smistamento in coda', 'smistamenti in coda')}: li scrive il worker, chiamando il modello del CMO. La pagina si aggiorna da sé.`;
  return skipped ? `${created} Lasciati fuori: ${skipped}.` : created;
}

// ——— Rapporto ———

/** Lo smistamento del rapporto, se è uno smistamento completato con una risposta leggibile. */
export function triageOfReport(report: Pick<AgentReportResponse, 'taskKey' | 'status' | 'output' | 'checks'>): {
  output: MailTriageReportOutput;
  checks: ReturnType<typeof parseMailTriageChecks>;
} | null {
  if (report.taskKey !== MAIL_TASK || report.status !== 'completed' || report.output === null || !isMailTriageOutput(report.output)) return null;
  return { output: report.output, checks: parseMailTriageChecks(report.checks) };
}

// ——— Dati inviati ———

export const MAIL_DATA_GROUP_TEXT: Readonly<Record<MailTriageDataGroup, string>> = {
  schemaVersion: 'versione dei dati',
  generatedAt: 'istante della lettura',
  today: 'giorno di oggi',
  message: 'oggetto, estratto e data del messaggio',
  sender: 'dominio e nome visualizzato del mittente',
  checks: 'confronti con l’anagrafica (conteggi)',
};

export const MAIL_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi (Roma)',
  message: 'Messaggio',
  'message.subject': 'Oggetto',
  'message.subjectTruncated': 'Oggetto tagliato',
  'message.excerpt': 'Estratto',
  'message.excerptTruncated': 'Estratto tagliato',
  'message.receivedAt': 'Ricevuto il',
  sender: 'Mittente',
  'sender.domain': 'Dominio (solo il dominio, mai l’indirizzo)',
  'sender.genericMailbox': 'Casella generica',
  'sender.displayName': 'Nome visualizzato',
  'sender.displayNameWithheld': 'Nome non inviato (conteneva un indirizzo o un numero)',
  checks: 'Controlli del codice',
  'checks.sameDomain': 'Stesso dominio',
  'checks.sameDomain.clients': 'Clienti',
  'checks.sameDomain.clientContacts': 'Referenti dei clienti',
  'checks.sameDomain.suppliers': 'Fornitori',
  'checks.sameDomain.leads': 'Lead',
  'checks.sameDomainSkipped': 'Perché il dominio non si confronta',
  'checks.sameAddressLeads': 'Lead con lo stesso indirizzo',
  'checks.samePendingCandidates': 'Altri messaggi in attesa dallo stesso indirizzo',
};

const SKIP_REASON_TEXT: Readonly<Record<string, string>> = {
  GENERIC_MAILBOX: 'casella generica: il dominio non dice nulla dell’azienda',
  NO_DOMAIN: 'indirizzo senza un dominio leggibile',
};

/** Valori detti in parole (confronti non possibili e il loro motivo, assenze); gli altri come arrivano. */
export function mailTriageValueText(path: string, value: unknown): string | null {
  if (path === 'checks.sameDomain' && value === null) return 'non confrontabile';
  if (path === 'checks.sameDomainSkipped') return value === null ? 'si confronta' : typeof value === 'string' ? `${SKIP_REASON_TEXT[value] ?? value} (${value})` : null;
  if (path === 'sender.domain' && value === null) return 'nessun dominio leggibile';
  if (path === 'sender.displayName' && value === null) return 'nessun nome inviato';
  if ((path === 'message.subject' || path === 'message.excerpt') && value === null) return 'vuoto';
  return null;
}

/** I dati che partirebbero, in parole, per la conferma di uno smistamento: mai l'indirizzo intero (non lo riceve). */
export function mailFactsSentence(facts: Record<string, unknown> | null): string {
  if (facts === null) return `Verranno inviati ${MAIL_DATA_SCOPE_NOTE}.`;
  const message = (facts.message ?? {}) as Record<string, unknown>;
  const sender = (facts.sender ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  const chars = (value: unknown, truncated: unknown, what: string): string =>
    typeof value === 'string' ? `${what} (${countLabel(Array.from(value).length, 'carattere', 'caratteri')}${truncated === true ? ', tagliato' : ''})` : `nessun ${what}`;
  parts.push(`${chars(message.subject, message.subjectTruncated, 'oggetto')}, ${chars(message.excerpt, message.excerptTruncated, 'estratto')} e quando è arrivato`);
  parts.push(
    typeof sender.domain === 'string'
      ? `del mittente solo il dominio ${sender.domain}${sender.genericMailbox === true ? ' (casella generica)' : ''}`
      : 'del mittente nessun dominio',
  );
  parts.push(
    typeof sender.displayName === 'string'
      ? `il nome visualizzato «${sender.displayName}»`
      : sender.displayNameWithheld === true
        ? 'non il nome visualizzato (conteneva un indirizzo o un numero)'
        : 'nessun nome visualizzato',
  );
  parts.push('i conteggi dei confronti con clienti, referenti, fornitori e lead');
  return `Verranno inviati: ${parts.join('; ')}. Mai l’indirizzo intero né il corpo del messaggio.`;
}
