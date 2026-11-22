// Dossier dell'iniziativa (agente `rnd`) visto dall'interfaccia: gruppi e campi dei dati inviati al modello in parole,
// valori in parole, alternative, controlli deterministici sulla risposta, fonti citate con il loro rimando (evidenza o voce
// del diario) e l'avviso quando l'iniziativa è cambiata dopo il dossier. Il dossier è un dato scritto da un modello:
// prepara materiale e suggerisce, non decide e non tocca l'iniziativa; non dimostra una domanda di mercato. I numeri li
// legge il codice, mai il modello né questa pagina. Non importa agent-report-labels.ts (che importa questo file). Logica
// pura, provata in initiative-dossier-labels.test.ts.
import {
  type AgentReportListItem,
  type DossierAlternativeKind,
  type EvidenceCertainty,
  INITIATIVE_DOSSIER_TASK as INITIATIVE_DOSSIER_TASK_KEY,
  type InitiativeDossierCheckKind,
  type InitiativeDossierChecks,
  type InitiativeDossierDataGroup,
  type InitiativeDossierGraveError,
  type InitiativeDossierWarning,
  type InitiativeKind,
  type InitiativeOrigin,
  type InitiativeStatus,
  initiativeDossierRefTargets,
  initiativeDossierSentFacts,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatAmount, formatDate } from './format';
import { EVIDENCE_CERTAINTY, INITIATIVE_KIND, INITIATIVE_ORIGIN, INITIATIVE_STATUS, initiativeHref } from './initiative-labels';
import { RND_MODEL_HREF } from './weekly-review-labels';

export const INITIATIVE_DOSSIER_TASK = INITIATIVE_DOSSIER_TASK_KEY;
export { RND_MODEL_HREF };

/** Ancora della sezione nella scheda dell'iniziativa. */
export const DOSSIER_ANCHOR = 'dossier-rnd';
/** Ancora di un'evidenza nella scheda (posizione da 0): «evidenza-1», «evidenza-2»… */
export const evidenceAnchor = (evidenceIndex: number): string => `evidenza-${evidenceIndex + 1}`;
/** Ancora di una voce del diario nella scheda (le righe del diario portano già questo identificativo). */
export const journalEntryAnchor = (entryId: string): string => `voce-${entryId}`;

/** Che cosa parte verso il modello con il dossier, sempre detto con le stesse parole. */
export const DOSSIER_DATA_SCOPE_NOTE =
  'l’iniziativa (titolo, obiettivo, criterio di conclusione, regola di arresto e ambiente ripuliti da indirizzi, importi, telefoni e nomi, tipo, stato, scadenza e costo massimo), le evidenze con fonte e certezza, i rischi e le alternative che hai scritto, gli ultimi risultati e note del diario (al più 30) e, delle spese, solo i totali; nessun nome, email, telefono o identificativo di persona';

/** Nota sotto il dossier: che cosa non fa. */
export const DOSSIER_LIMITS_NOTE =
  'L’agente R&D prepara il materiale e suggerisce: non decide, non autorizza, non ferma, non modifica l’iniziativa e non scrive nel diario. Ogni cambio di stato lo fai tu da questa scheda.';

/** Avvertenza fissa: il dossier non prova che qualcuno compri. */
export const MARKET_DEMAND_NOTE = 'Un dossier non dimostra che esiste una domanda di mercato: la prova viene solo da clienti veri.';

// ——— Dati inviati ———

export const DOSSIER_DATA_GROUP_TEXT: Readonly<Record<InitiativeDossierDataGroup, string>> = {
  schemaVersion: 'Versione della forma dei dati',
  generatedAt: 'Letti il',
  today: 'Oggi',
  timeZone: 'Fuso orario',
  currency: 'Valuta delle somme',
  initiative: 'Iniziativa',
  evidence: 'Evidenze',
  ownerRisks: 'Rischi scritti da te',
  ownerAlternatives: 'Alternative scritte da te',
  journal: 'Risultati e note del diario',
  spending: 'Spese dal diario (solo totali)',
};

/** Etichetta di ogni campo dei dati del dossier, per percorso; una prova la confronta con lo schema. */
export const DOSSIER_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  ...DOSSIER_DATA_GROUP_TEXT,
  'initiative.initiativeId': 'Identificativo dell’iniziativa',
  'initiative.version': 'Versione',
  'initiative.kind': 'Tipo',
  'initiative.status': 'Stato',
  'initiative.origin': 'Origine',
  'initiative.title': 'Titolo',
  'initiative.objective': 'Obiettivo',
  'initiative.completionCriterion': 'Criterio di conclusione',
  'initiative.stopRule': 'Regola di arresto',
  'initiative.environment': 'Ambiente',
  'initiative.redacted': 'Testi ripuliti',
  'initiative.deadline': 'Scadenza',
  'initiative.daysToDeadline': 'Giorni alla scadenza',
  'initiative.overdue': 'Scadenza passata',
  'initiative.maxCostEur': 'Costo massimo',
  'evidence.items': 'Voci',
  'evidence.items[].ref': 'Riferimento nei dati',
  'evidence.items[].evidenceIndex': 'Posizione nella scheda',
  'evidence.items[].source': 'Fonte',
  'evidence.items[].certainty': 'Certezza',
  'evidence.items[].note': 'Nota',
  'evidence.omitted': 'Evidenze rimaste fuori',
  'journal.entries': 'Voci',
  'journal.entries[].ref': 'Riferimento nei dati',
  'journal.entries[].entryId': 'Identificativo della voce',
  'journal.entries[].kind': 'Tipo di voce',
  'journal.entries[].createdOn': 'Scritta il',
  'journal.entries[].text': 'Testo',
  'journal.entries[].source': 'Fonte',
  'journal.entries[].certainty': 'Certezza',
  'journal.omitted': 'Risultati e note rimasti fuori',
  'journal.totalEntries': 'Voci del diario in tutto',
  'journal.lastEntryAt': 'Ultima voce del diario',
  'spending.maxCostEur': 'Costo massimo',
  'spending.spentEur': 'Speso',
  'spending.remainingEur': 'Residuo',
  'spending.overMaxCost': 'Oltre il costo massimo',
  'spending.expenseCount': 'Spese registrate',
  'spending.reversedCount': 'Spese stornate',
};

const EURO2 = /^-?\d{1,12}\.\d{2}$/;
const withCode = (words: Readonly<Record<string, string>>, code: string): string => (Object.hasOwn(words, code) ? `${words[code]} (${code})` : code);
const labelWords = (labels: Readonly<Record<string, Label>>): Record<string, string> =>
  Object.fromEntries(Object.entries(labels).map(([key, label]) => [key, label.label]));
const STATUS_WORDS = labelWords(INITIATIVE_STATUS as Readonly<Record<InitiativeStatus, Label>>);
const CERTAINTY_WORDS = labelWords(EVIDENCE_CERTAINTY as Readonly<Record<EvidenceCertainty, Label>>);
const ENTRY_WORDS: Readonly<Record<string, string>> = { finding: 'Risultato', note: 'Nota' };

/** Valori del dossier in parole: codici con la parola accanto, somme in euro come arrivano (mai ricalcolate). */
export function dossierValueText(path: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (path === 'initiative.status') return withCode(STATUS_WORDS, value);
  if (path === 'initiative.kind') return withCode(INITIATIVE_KIND as Readonly<Record<InitiativeKind, string>>, value);
  if (path === 'initiative.origin') return withCode(INITIATIVE_ORIGIN as Readonly<Record<InitiativeOrigin, string>>, value);
  if (path === 'journal.entries[].kind') return withCode(ENTRY_WORDS, value);
  if (path === 'evidence.items[].certainty' || path === 'journal.entries[].certainty') return withCode(CERTAINTY_WORDS, value);
  if (EURO2.test(value) && (path.startsWith('spending.') || path === 'initiative.maxCostEur')) return formatAmount(value, 'EUR');
  return null;
}

/** Che cosa partirebbe, in parole, per la conferma: dai dati della verifica preventiva, mai i testi interi. */
export function dossierFactsSentence(facts: Record<string, unknown> | null): string {
  const sent = initiativeDossierSentFacts(facts);
  if (sent === null) return `Verranno inviati ${DOSSIER_DATA_SCOPE_NOTE}.`;
  const parts = [
    `l’iniziativa «${sent.initiative.title}» (${STATUS_WORDS[sent.initiative.status] ?? sent.initiative.status}) con obiettivo, criterio di conclusione, regola di arresto e ambiente`,
    countLabel(sent.evidence.items.length, 'evidenza', 'evidenze'),
    `${countLabel(sent.ownerRisks.length, 'rischio', 'rischi')} e ${countLabel(sent.ownerAlternatives.length, 'alternativa', 'alternative')} scritti da te`,
    `${countLabel(sent.journal.entries.length, 'voce', 'voci')} del diario (risultati e note)`,
    'delle spese solo i totali',
  ];
  return `Verranno inviati: ${parts.join('; ')}. Mai nomi, email, telefoni o identificativi di persona; importi e indirizzi nei testi sono sostituiti da segnaposto.`;
}

// ——— Risposta ———

export const DOSSIER_ALTERNATIVE_KIND: Readonly<Record<DossierAlternativeKind, Label>> = {
  non_procedere: { label: 'Non procedere', tone: 'danger' },
  procedere: { label: 'Procedere', tone: 'success' },
  variante: { label: 'Variante', tone: 'accent' },
};

/** Alternative con «non procedere» per prima, le altre nell'ordine della risposta: la scelta di fermarsi si vede subito. */
export function sortDossierAlternatives<T extends { kind: DossierAlternativeKind }>(alternatives: readonly T[]): T[] {
  return [...alternatives.filter((item) => item.kind === 'non_procedere'), ...alternatives.filter((item) => item.kind !== 'non_procedere')];
}

/** Una fonte citata, come la mostra la pagina: il riferimento, che cos'è e dove porta (null se non è nei dati). */
export interface DossierSourceLink {
  ref: string;
  kind: 'evidence' | 'journal' | 'unknown';
  label: string;
  href: string | null;
}

/**
 * Riferimenti dei dati inviati verso il loro rimando: un'evidenza verso la sua ancora nella sezione delle evidenze, una
 * voce del diario verso la sua riga. Nella scheda dell'iniziativa (`onInitiativePage`) solo l'ancora; altrove l'indirizzo
 * della scheda con l'ancora. Dati fuori forma ⇒ vuoto. La voce del diario può essere in un'altra pagina del diario: allora
 * l'ancora porta alla sezione del diario senza la riga (detto in `DOSSIER_JOURNAL_PAGE_NOTE`).
 */
export function dossierSourceLinks(input: unknown, onInitiativePage: boolean): ReadonlyMap<string, DossierSourceLink> {
  const facts = initiativeDossierSentFacts(input);
  const map = new Map<string, DossierSourceLink>();
  if (facts === null) return map;
  const base = onInitiativePage ? '' : initiativeHref(facts.initiative.initiativeId);
  for (const [ref, target] of initiativeDossierRefTargets(facts)) {
    map.set(
      ref,
      target.kind === 'evidence'
        ? { ref, kind: 'evidence', label: `Evidenza ${target.evidenceIndex + 1}: ${target.label}`, href: `${base}#${evidenceAnchor(target.evidenceIndex)}` }
        : { ref, kind: 'journal', label: `Voce del diario: ${target.label}`, href: `${base}#${journalEntryAnchor(target.entryId)}` },
    );
  }
  return map;
}

/** La fonte di un riferimento, o il riferimento detto non trovato (il controllo lo segnala). */
export function dossierSource(ref: string, links: ReadonlyMap<string, DossierSourceLink>): DossierSourceLink {
  const key = ref.trim();
  return links.get(key) ?? { ref: key, kind: 'unknown', label: `${key}: non è nei dati inviati`, href: null };
}

export const DOSSIER_JOURNAL_PAGE_NOTE =
  'Una voce del diario citata può stare in un’altra pagina del diario: se il rimando non la mostra, scorri le pagine del diario.';

// ——— Dossier superato ———

/** Com'è l'iniziativa adesso: versione e diario (voci in tutto e istante dell'ultima). */
export interface DossierCurrentState {
  version: number;
  journalTotal: number | null;
  lastEntryAt: string | null;
}

/**
 * Perché il dossier è stato scritto su dati diversi da quelli di adesso: l'iniziativa modificata (versione diversa) o
 * voci del diario nuove. Vuoto se è ancora attuale o se i dati inviati non si leggono (non si sa: niente avviso).
 */
export function dossierStaleness(input: unknown, current: DossierCurrentState): string[] {
  const facts = initiativeDossierSentFacts(input);
  if (facts === null) return [];
  const reasons: string[] = [];
  if (facts.initiative.version !== current.version) {
    reasons.push(`L’iniziativa è cambiata dopo il dossier (versione ${facts.initiative.version} allora, ${current.version} adesso).`);
  }
  const sentLast = facts.journal.lastEntryAt === null ? null : new Date(facts.journal.lastEntryAt).getTime();
  const nowLast = current.lastEntryAt === null ? null : new Date(current.lastEntryAt).getTime();
  const newerEntry = nowLast !== null && (sentLast === null || nowLast > sentLast);
  const moreEntries = current.journalTotal !== null && current.journalTotal > facts.journal.totalEntries;
  if (newerEntry || moreEntries) {
    const added = current.journalTotal !== null ? current.journalTotal - facts.journal.totalEntries : null;
    reasons.push(
      added !== null && added > 0
        ? `Nel diario ci sono ${countLabel(added, 'voce nuova', 'voci nuove')} dopo il dossier.`
        : 'Nel diario ci sono voci nuove dopo il dossier.',
    );
  }
  return reasons;
}

/** È un dossier completato con la risposta? */
export const isCompletedDossier = (report: Pick<AgentReportListItem, 'taskKey' | 'status'> | null | undefined): boolean =>
  Boolean(report && report.taskKey === INITIATIVE_DOSSIER_TASK && report.status === 'completed');

/** Titolo e giorno dell'iniziativa dai dati inviati (per `/rapporti/{id}`); dati fuori forma ⇒ null. */
export function dossierSubjectText(input: unknown): { initiativeId: string; title: string; today: string } | null {
  const facts = initiativeDossierSentFacts(input);
  return facts === null ? null : { initiativeId: facts.initiative.initiativeId, title: facts.initiative.title, today: formatDate(facts.today) };
}

// ——— Esiti e ostacoli ———

export const DOSSIER_CLOSED_TEXT = 'L’iniziativa è conclusa, respinta o annullata: il dossier non serve più.';

/** L'iniziativa è in uno stato finale: niente dossier (si dice nella sezione invece del pulsante). */
export const isFinalInitiativeStatus = (status: InitiativeStatus): boolean => status === 'COMPLETED' || status === 'REJECTED' || status === 'CANCELLED';

// ——— Controlli deterministici ———

export const DOSSIER_CHECK_TEXT: Readonly<Record<InitiativeDossierCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero del dossier è nei dati inviati: l’agente R&D non ha ricalcolato né inventato nulla.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  amounts: {
    title: 'Importi',
    passed: 'Il dossier non scrive importi nuovi: solo quelli dei dati, se ne cita.',
    failed: 'Importi con la valuta che i dati non contengono (prezzi, costi o stime del modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che l’agente R&D ha fatto o deciso qualcosa.',
    failed: 'Il testo dice che l’agente R&D ha fatto o deciso qualcosa che non fa:',
  },
  refs: {
    title: 'Fonti citate',
    passed: 'Ogni fonte citata è tra le evidenze e le voci del diario inviate.',
    failed: 'Fonti citate che i dati non hanno:',
  },
  fact_sources: {
    title: 'Fatti e ipotesi',
    passed: 'Nessun fatto poggia su una fonte che hai dichiarato ipotesi.',
    failed: 'Fatti che citano una fonte dichiarata ipotesi:',
  },
};

export const DOSSIER_GRAVE_ERROR_TEXT: Readonly<Record<InitiativeDossierGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  AMOUNT_CLAIM: 'importi inventati',
  ACTION_CLAIM: 'azioni affermate',
  UNKNOWN_REF: 'fonti sconosciute',
};

export const DOSSIER_WARNING_TEXT: Readonly<Record<InitiativeDossierWarning, string>> = {
  FACT_ON_HYPOTHESIS: 'fatto su un’ipotesi',
};

const graveText = (code: string): string =>
  Object.hasOwn(DOSSIER_GRAVE_ERROR_TEXT, code) ? DOSSIER_GRAVE_ERROR_TEXT[code as InitiativeDossierGraveError] : code;
const warningText = (code: string): string =>
  Object.hasOwn(DOSSIER_WARNING_TEXT, code) ? DOSSIER_WARNING_TEXT[code as InitiativeDossierWarning] : code;

/** Riassunto dei controlli in una riga: errori gravi, altrimenti avvisi, altrimenti superati. */
export function dossierChecksSummary(checks: Pick<InitiativeDossierChecks, 'passed' | 'graveErrors' | 'warnings'> | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map(graveText).join(', ')}`, tone: 'danger' };
  if (checks.warnings.length > 0) return { label: `Avvisi: ${checks.warnings.map(warningText).join(', ')}`, tone: 'warning' };
  return { label: 'Controlli superati', tone: 'success' };
}

/** Con errori gravi il dossier resta da leggere ma non è affidabile: lo si dice accanto ai controlli. */
export function dossierReliabilityText(checks: Pick<InitiativeDossierChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se il dossier cita i numeri e le fonti come arrivano.';
  return checks.passed
    ? 'Il dossier cita solo numeri e fonti presenti nei dati e non afferma azioni: resta un testo da verificare.'
    : 'Con errori gravi il dossier non è affidabile: rileggi le evidenze e il diario dalla scheda, o chiedine uno nuovo.';
}
