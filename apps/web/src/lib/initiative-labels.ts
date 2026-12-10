// Iniziative in parole (migrazione 0043): stati, tipi, origini, certezza delle evidenze, consuntivo, requisiti mancanti,
// comandi del ciclo e tetti della regola 6. Solo testi dell'interfaccia dai dati dell'API: nessuna regola di dominio qui
// (transizioni ammesse, requisiti e tetti li decide l'API). Provato in initiative-labels.test.ts.
import type {
  EvidenceCertainty,
  InitiativeBlocker,
  InitiativeBlockerCode,
  InitiativeCapsResponse,
  InitiativeDecision,
  InitiativeKind,
  InitiativeOrigin,
  InitiativeOutcome,
  InitiativeStatus,
  InitiativeTransitionResponse,
  PolicyLimitsResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';

export const INITIATIVE_BASE = '/iniziative';
export const initiativeHref = (id: string): string => `${INITIATIVE_BASE}/${encodeURIComponent(id)}`;

export const INITIATIVE_STATUS: Readonly<Record<InitiativeStatus, Label>> = {
  DRAFT: { label: 'Bozza', tone: 'neutral' },
  PROPOSED: { label: 'Proposta', tone: 'accent' },
  EVALUATING: { label: 'In valutazione', tone: 'accent' },
  AUTHORIZED: { label: 'Autorizzata', tone: 'success' },
  IN_PROGRESS: { label: 'In corso', tone: 'success' },
  UNDER_REVIEW: { label: 'In revisione', tone: 'warning' },
  BLOCKED: { label: 'Bloccata', tone: 'danger' },
  COMPLETED: { label: 'Conclusa', tone: 'neutral' },
  REJECTED: { label: 'Rifiutata', tone: 'neutral' },
  CANCELLED: { label: 'Annullata', tone: 'neutral' },
};

export const INITIATIVE_KIND: Readonly<Record<InitiativeKind, string>> = {
  strategic: 'Strategica',
  research: 'Ricerca',
};

export const INITIATIVE_KIND_HINT: Readonly<Record<InitiativeKind, string>> = {
  strategic: 'una scelta per l’azienda (un servizio nuovo, un mercato, un modo di lavorare)',
  research: 'una prova da fare (uno strumento, un prototipo, un’analisi): conta nel tetto della ricerca contemporanea',
};

export const INITIATIVE_ORIGIN: Readonly<Record<InitiativeOrigin, string>> = {
  owner: 'Proprietario',
  ceo: 'CEO (agente)',
  rnd: 'R&D (agente)',
};

export const EVIDENCE_CERTAINTY: Readonly<Record<EvidenceCertainty, Label>> = {
  fact: { label: 'Fatto', tone: 'success' },
  inference: { label: 'Inferenza', tone: 'accent' },
  hypothesis: { label: 'Ipotesi', tone: 'warning' },
};

export const INITIATIVE_OUTCOME: Readonly<Record<InitiativeOutcome, string>> = {
  goal_met: 'Obiettivo raggiunto',
  goal_not_met: 'Obiettivo non raggiunto',
  stopped: 'Fermata (regola di stop)',
};

export const INITIATIVE_DECISION: Readonly<Record<InitiativeDecision, string>> = {
  continue_with_new_decision: 'Proseguire, con una decisione nuova',
  stop: 'Fermarsi',
};

/** Requisito mancante in parole, con che cosa fare. */
export const BLOCKER_TEXT: Readonly<Record<InitiativeBlockerCode, string>> = {
  ALTERNATIVES_TOO_FEW: 'Servono almeno tre alternative considerate (anche «non fare nulla»).',
  MAX_COST_MISSING: 'Manca il costo massimo: oltre quella cifra l’iniziativa si ferma.',
  DEADLINE_MISSING: 'Manca la scadenza.',
  DEADLINE_PASSED: 'La scadenza è già passata: spostala prima di autorizzare.',
  STOP_RULE_MISSING: 'Manca la regola di stop: quando ci si ferma anche prima della scadenza.',
  COMPLETION_CRITERION_MISSING: 'Manca il criterio di completamento: come si capisce che è fatta.',
  EVIDENCE_MISSING: 'Serve almeno un’evidenza, con la fonte e quanto è certa.',
  REPORT_INCOMPLETE: 'Il consuntivo va scritto per intero: esito, costo effettivo, decisione e resoconto.',
};

/** Requisiti mancanti senza ripetizioni (il consuntivo incompleto vale una riga sola). */
export function blockerLines(blockers: readonly InitiativeBlocker[]): string[] {
  return [...new Set(blockers.map((blocker) => BLOCKER_TEXT[blocker.code]))];
}

/** Comando del ciclo: etichetta del pulsante e testo della conferma, secondo lo stato di partenza. */
export interface TransitionCommand {
  label: string;
  confirm: string;
  /** Pulsante principale (il passo in avanti). */
  primary: boolean;
}

export function transitionCommand(from: InitiativeStatus, to: InitiativeStatus): TransitionCommand {
  switch (to) {
    case 'PROPOSED':
      return { label: 'Proponi', confirm: 'La bozza diventa una proposta da valutare. Il contenuto resta modificabile.', primary: true };
    case 'EVALUATING':
      return { label: 'Avvia la valutazione', confirm: 'La proposta entra in valutazione. Il contenuto resta modificabile fino all’autorizzazione.', primary: true };
    case 'AUTHORIZED':
      return {
        label: 'Autorizza',
        confirm:
          'Autorizzi l’iniziativa con il costo massimo, la scadenza, la regola di stop e il criterio di completamento di adesso: da qui il contenuto non si modifica più. Un’iniziativa di ricerca conta nel tetto della ricerca contemporanea.',
        primary: true,
      };
    case 'REJECTED':
      return { label: 'Rifiuta', confirm: 'L’iniziativa viene rifiutata: è uno stato finale, non si riapre. Scrivi il motivo.', primary: false };
    case 'IN_PROGRESS':
      if (from === 'BLOCKED') return { label: 'Sblocca', confirm: 'Il lavoro riprende.', primary: true };
      if (from === 'UNDER_REVIEW') {
        return { label: 'Revisione negativa: riprendi il lavoro', confirm: 'La revisione non è passata: l’iniziativa torna in corso. Scrivi che cosa manca.', primary: false };
      }
      return { label: 'Avvia il lavoro', confirm: 'L’iniziativa autorizzata entra in corso.', primary: true };
    case 'UNDER_REVIEW':
      return { label: 'Manda in revisione', confirm: 'Il lavoro è finito: si controlla il risultato con il criterio di completamento.', primary: true };
    case 'BLOCKED':
      return { label: 'Segna bloccata', confirm: 'Il lavoro è fermo per un ostacolo. Scrivi quale.', primary: false };
    case 'COMPLETED':
      return {
        label: 'Chiudi con il consuntivo',
        confirm: 'Chiudi l’iniziativa con il consuntivo firmato da te: è uno stato finale, non si modifica più.',
        primary: true,
      };
    case 'CANCELLED':
      return { label: 'Annulla l’iniziativa', confirm: 'L’iniziativa viene annullata: è uno stato finale, non si riapre. Scrivi il motivo.', primary: false };
    default:
      return { label: INITIATIVE_STATUS[to].label, confirm: 'Cambi lo stato dell’iniziativa.', primary: false };
  }
}

/** Chi ha fatto il passo, in parole. */
export function transitionActor(transition: Pick<InitiativeTransitionResponse, 'actorUserId' | 'actorAgentKey'>): string {
  if (transition.actorUserId) return 'il proprietario';
  if (transition.actorAgentKey === 'ceo') return 'il CEO (agente)';
  if (transition.actorAgentKey === 'rnd') return 'R&D (agente)';
  return transition.actorAgentKey ? `l’agente ${transition.actorAgentKey}` : 'non indicato';
}

/** Un passo della storia in parole: «Creata come bozza» o «Da In valutazione a Autorizzata». */
export function transitionText(transition: Pick<InitiativeTransitionResponse, 'fromStatus' | 'toStatus'>): string {
  if (transition.fromStatus === null) return 'Creata come bozza';
  return `Da «${INITIATIVE_STATUS[transition.fromStatus].label}» a «${INITIATIVE_STATUS[transition.toStatus].label}»`;
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/**
 * Fascia dei tetti: «Tetti: 0 di 3 iniziative autonome oggi · 1 di 2 di ricerca in corso (proposti)». «Proposti» se la
 * policy non li fissa (valgono comunque); se solo uno è proposto, lo si dice accanto a quello.
 */
export function capsBandText(caps: InitiativeCapsResponse): string {
  const both = caps.dailyIsProposed && caps.researchIsProposed;
  const daily = `${caps.autonomousToday} di ${caps.dailyInitiativeCap} ${plural(caps.dailyInitiativeCap, 'iniziativa autonoma', 'iniziative autonome')} oggi`;
  const research = `${caps.researchActive} di ${caps.concurrentResearchCap} di ricerca in corso`;
  if (both) return `Tetti: ${daily} · ${research} (proposti)`;
  return `Tetti: ${daily}${caps.dailyIsProposed ? ' (proposto)' : ''} · ${research}${caps.researchIsProposed ? ' (proposto)' : ''}`;
}

/** Nota fissa: oggi nessun agente crea iniziative (i gradi C e D delle deleghe non sono realizzati). */
export const CEO_GRADE_NOTE =
  'Oggi nessun agente crea iniziative: sulle iniziative il CEO è al grado A (osserva e suggerisce, non decide) e nessuna delega lo cambia, quindi le scrivi tu. Il tetto giornaliero conta solo quelle autonome, nate da un agente.';

/** Che cosa fanno i due tetti (regola 6), per la fascia e per la scheda della policy. */
export const CAPS_NOTE =
  'Oltre un tetto la richiesta è rifiutata: non va in coda e non passa da sola. Le iniziative di ricerca contano dal momento in cui sono autorizzate fino alla chiusura o all’annullamento.';

/** Tetto delle iniziative autonome dalla policy, in parole. */
export function dailyInitiativeCapText(limits: Pick<PolicyLimitsResponse, 'dailyInitiativeCap' | 'dailyInitiativeCapIsProposed'>): string {
  const value = `${limits.dailyInitiativeCap} ${plural(limits.dailyInitiativeCap, 'iniziativa autonoma', 'iniziative autonome')} al giorno`;
  return limits.dailyInitiativeCapIsProposed ? `${value} (proposto, non approvato: la policy non lo fissa)` : `${value} (fissato nella policy)`;
}

/** Tetto della ricerca contemporanea dalla policy, in parole. */
export function concurrentResearchCapText(limits: Pick<PolicyLimitsResponse, 'concurrentResearchCap' | 'concurrentResearchCapIsProposed'>): string {
  const value = `${limits.concurrentResearchCap} ${plural(limits.concurrentResearchCap, 'iniziativa', 'iniziative')} di ricerca alla volta`;
  return limits.concurrentResearchCapIsProposed ? `${value} (proposto, non approvato: la policy non lo fissa)` : `${value} (fissato nella policy)`;
}

/** Esiti noti nell'indirizzo (`?esito=`): ogni altro valore non mostra nulla. */
const OUTCOMES: Readonly<Record<string, string>> = {
  creata: 'Iniziativa creata come bozza.',
  salvata: 'Modifiche salvate.',
  'tetto-ricerca':
    'Autorizzazione rifiutata: il tetto delle iniziative di ricerca contemporanee è già raggiunto. Non è in coda: chiudi o annulla un’altra ricerca, oppure cambia il tetto nella policy, poi riprova.',
  'versione-cambiata': 'L’iniziativa era stata cambiata nel frattempo: la pagina mostra ora la versione aggiornata. Controlla e riprova.',
  'non-modificabile': 'Il contenuto non si modifica più: l’iniziativa è oltre la valutazione.',
  'diario-chiuso':
    'Il diario non si scrive più: l’iniziativa ha cambiato stato nel frattempo. La pagina mostra ora lo stato aggiornato; la voce non è stata aggiunta.',
  'gia-stornata': 'La spesa era già stornata: ogni spesa si storna una volta sola. La pagina mostra ora lo storno esistente.',
};

/** Esiti che la scheda mostra come errore (gli altri come informazione o conferma). */
export const INITIATIVE_ERROR_OUTCOMES: readonly string[] = ['tetto-ricerca', 'diario-chiuso', 'gia-stornata'];

export function initiativeOutcomeMessage(value: string | string[] | undefined): { key: string; text: string } | null {
  const key = Array.isArray(value) ? value[0] : value;
  if (key === undefined || !Object.hasOwn(OUTCOMES, key)) return null;
  return { key, text: OUTCOMES[key] as string };
}

/** Avvisi della scheda: oltre il costo massimo, scadenza passata. */
export function initiativeWarnings(initiative: { overBudget: boolean; overdue: boolean }): string[] {
  return [
    ...(initiative.overBudget ? ['Il costo effettivo dichiarato supera il costo massimo autorizzato.'] : []),
    ...(initiative.overdue ? ['La scadenza è passata e l’iniziativa non è conclusa: applica la regola di stop o decidi come proseguire.'] : []),
  ];
}

export const KIND_OPTIONS = [
  { value: 'strategic', label: 'Strategica' },
  { value: 'research', label: 'Ricerca' },
] as const;

export const CERTAINTY_OPTIONS = [
  { value: 'fact', label: 'Fatto' },
  { value: 'inference', label: 'Inferenza' },
  { value: 'hypothesis', label: 'Ipotesi' },
] as const;

export const OUTCOME_OPTIONS = (Object.keys(INITIATIVE_OUTCOME) as InitiativeOutcome[]).map((value) => ({ value, label: INITIATIVE_OUTCOME[value] }));
export const DECISION_OPTIONS = (Object.keys(INITIATIVE_DECISION) as InitiativeDecision[]).map((value) => ({ value, label: INITIATIVE_DECISION[value] }));
