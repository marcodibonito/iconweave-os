// Deleghe a gradi viste dall'interfaccia (Impostazioni · Deleghe, puntata 80): che cosa una delega non fa mai, i quattro
// gradi, stato dei gate in parole, conferme, riepilogo, riga della Home. Validità, conteggi e residui arrivano dall'API e
// non si ricalcolano; qui si traduce soltanto, più due aiuti: il giorno della scadenza e il verso di una modifica (lo
// decide comunque il Governor). Dei gate non si scrive mai un verdetto. Logica pura, provata in delegation-labels.test.ts.
import type {
  DelegationActivityResponse,
  DelegationGateResponse,
  DelegationGradeValue,
  DelegationResponse,
  DelegationsResponse,
  DelegationStateResponse,
} from '@iconweave/contracts';
import { zonedParts } from './calendar';
import type { Label } from './crm-labels';
import { delegationInvalidText, delegationUseText } from './delegation-codes';
import { countLabel, formatDate, formatDateTime, fromLocalDateTimeInput } from './format';
import { centsText, delegationActivityText } from './governance-labels';
import type { FilterSpec } from './list-params';

export const DELEGATIONS_HREF = '/impostazioni/deleghe';
export const HELD_TASKS_ANCHOR = 'compiti-fermi';
export const GRANT_ANCHOR = 'concedi';

/** Che cosa una delega non fa mai, sempre in cima alla pagina. */
export const DELEGATION_NEVER: readonly string[] = [
  'Non invia email, non paga, non firma contratti e non scrive su nessun servizio esterno.',
  'Non dà consensi al posto tuo: ogni azione che chiede il tuo consenso continua a chiederlo.',
  'Non cambia permessi, tetti di spesa, modelli né la delega stessa.',
  'Non vale per il CEO verso sé stesso: apre compiti solo per gli agenti che scegli.',
];

export const DELEGATION_SIGNING_NOTE =
  'Firmare un verbale non concede nulla: rende solo possibile la concessione, che fai tu qui. Un No-Go, una revisione scaduta o la durata della delega finita nel verbale fermano subito anche una delega già concessa.';

/** Dopo una revoca (o con la delega ferma) i compiti aperti restano. */
export const AFTER_REVOKE_NOTE =
  'I compiti già aperti restano aperti, ma il battito non li tocca finché non li prendi in carico uno per uno.';

// ——— Gradi ———

export type Grade = 'A' | DelegationGradeValue;

export const GRADE_TEXT: Readonly<Record<Grade, { title: string; text: string }>> = {
  A: { title: 'Osserva e suggerisce', text: 'Il CEO scrive rapporti e propone compiti; apri tu quelli che accetti. È sempre attivo e non chiede nessuna delega.' },
  B: { title: 'Apre compiti', text: 'Il CEO apre da solo i compiti che propone agli altri agenti, entro i limiti che scrivi nella delega.' },
  C: { title: 'Scrive bozze di iniziative', text: 'Il CEO scriverebbe da solo le bozze delle iniziative.' },
  D: { title: 'Avvia ricerche', text: 'Il CEO avvierebbe da solo una ricerca.' },
};

/** Stato vero di un grado. C e D non sono realizzati: nessun comando, qualunque sia lo stato dei gate. */
export function gradeState(activity: DelegationActivityResponse, delegation: DelegationStateResponse | undefined): Label {
  if (!activity.available) return { label: 'Non ancora realizzato', tone: 'neutral' };
  if (delegation) return delegationState(delegation);
  return activity.gatesOk ? { label: 'Non concesso', tone: 'neutral' } : { label: 'Non concedibile adesso', tone: 'warning' };
}

/** Stato di una delega: vale, oppure perché no. */
export function delegationState(delegation: Pick<DelegationStateResponse, 'invalid' | 'nextUseBlockedBy'>): Label {
  if (delegation.invalid !== null) {
    return { label: delegationInvalidText(delegation.invalid).label, tone: delegation.invalid === 'DELEGATION_SUSPENDED' ? 'warning' : 'danger' };
  }
  return delegation.nextUseBlockedBy === null ? { label: 'Attiva', tone: 'success' } : { label: 'Attiva, ma adesso non apre', tone: 'warning' };
}

/** Il motivo dello stato, in una frase. */
export function delegationStateText(delegation: Pick<DelegationStateResponse, 'invalid' | 'nextUseBlockedBy'>): string {
  if (delegation.invalid !== null) return delegationInvalidText(delegation.invalid).text;
  switch (delegation.nextUseBlockedBy) {
    case null:
      return 'Alle prossime proposte il CEO può aprire da solo un compito in regola.';
    case 'DAILY_LIMIT_REACHED':
      return 'Per oggi le aperture sono finite: riprende domani.';
    case 'PLAFOND_EXCEEDED':
      return 'Quello che resta del plafond non basta per un altro compito: non si libera da solo.';
    case 'EMERGENCY_STOP':
      return 'L’arresto di emergenza è attivo: nessuna delega si usa finché non riprendi.';
    default:
      return delegationUseText(delegation.nextUseBlockedBy).text;
  }
}

// ——— Gate ———

/** Stato di un gate richiesto, in parole: mai un giudizio sul gate, solo che cosa dice l'ultimo verbale. */
export function gateStateLabel(gate: DelegationGateResponse): Label {
  switch (gate.state) {
    case 'no_decision':
      return { label: 'Manca il verbale', tone: 'warning' };
    case 'no_go':
      return { label: 'No-Go', tone: 'danger' };
    case 'review_overdue':
      return { label: `Revisione scaduta il ${formatDate(gate.reviewOn)}`, tone: 'danger' };
    case 'delegation_ended':
      return { label: `Delega firmata finita il ${formatDate(gate.delegationUntil)}`, tone: 'danger' };
    case 'ok':
      return { label: `Verbale valido fino al ${formatDate(gateLastDay(gate))}`, tone: 'success' };
  }
}

/** Ultimo giorno in cui il verbale basta: il primo tra revisione e «delega fino a» (compreso). */
export function gateLastDay(gate: Pick<DelegationGateResponse, 'reviewOn' | 'delegationUntil'>): string | null {
  const days = [gate.reviewOn, gate.delegationUntil].filter((day): day is string => day !== null).sort();
  return days[0] ?? null;
}

/** Perché la concessione è spenta; null se si può concedere. */
export function grantBlockedText(overview: DelegationsResponse, activity: DelegationActivityResponse): string | null {
  if (!activity.available) return 'Questo grado non è ancora realizzato.';
  if (!overview.policyValid) return 'La policy in vigore non è leggibile: nessuna delega vale e non se ne concedono.';
  if (overview.delegations.some((item) => item.activity === activity.key)) return 'C’è già una delega: revocala prima di concederne una nuova.';
  if (!activity.gatesOk) {
    const missing = activity.gates.filter((gate) => gate.state !== 'ok').map((gate) => gate.gateKey);
    return `Serve un verbale Go valido di ${missing.join(' e ')}: firmalo prima, se lo decidi.`;
  }
  return null;
}

// ——— Scadenza come giorno ———

const pad = (value: number): string => String(value).padStart(2, '0');

/** Giorno di Roma di un istante, `AAAA-MM-GG`. */
export function romeDayOf(instant: string | Date): string {
  const p = zonedParts(new Date(instant));
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Fine di un giorno di Roma come istante (23:59:59.999, con l'ora legale giusta per quel giorno). Un testo che non è un
 * giorno vero resta com'è: lo respinge lo schema.
 */
export function endOfRomeDay(day: string): string {
  const clean = day.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || Number.isNaN(Date.parse(`${clean}T00:00:00Z`)) || addDays(clean, 0) !== clean) return clean;
  return new Date(Date.parse(fromLocalDateTimeInput(`${clean}T23:59`)) + 59_999).toISOString();
}

/** Ultimo giorno scegliibile: la sua fine resta entro la durata massima dalla concessione (ore piene, col cambio d'ora). */
export function lastExpiryDay(grantedAt: string, maxDays: number): string {
  const limit = Date.parse(grantedAt) + maxDays * 86_400_000;
  let day = addDays(romeDayOf(grantedAt), maxDays + 1);
  while (Date.parse(endOfRomeDay(day)) > limit) day = addDays(day, -1);
  return day;
}

// ——— Che cosa potrà fare, in parole ———

const AGENT_NAME: Readonly<Record<string, string>> = { ceo: 'CEO', cfo: 'CFO', cmo: 'CMO', cto: 'CTO', rnd: 'R&D' };
export const delegationAgentName = (key: string): string => (Object.hasOwn(AGENT_NAME, key) ? (AGENT_NAME[key] as string) : key);
export const agentsText = (keys: readonly string[]): string => (keys.length === 0 ? 'nessuno' : keys.map(delegationAgentName).join(', '));

/** Valori di una delega come li scrive il modulo; un valore non valido resta testo e si dice «da correggere». */
export interface DelegationTerms {
  targetAgents: readonly string[];
  maxPerDay: number | string;
  maxCostCentsPerTask: number | string;
  plafondCents: number | string;
  heartbeatAllowed: boolean;
  expiresAt: string;
  stopAfterCancelled: number | string;
}

const FIX = 'da correggere';
const money = (value: number | string): string => (typeof value === 'number' && value >= 0 ? centsText(value) : FIX);
const count = (value: number | string, one: string, many: string): string => (typeof value === 'number' && value > 0 ? countLabel(value, one, many) : FIX);
const validInstant = (value: string): boolean => /T/.test(value) && !Number.isNaN(Date.parse(value));

/** Quando si ferma da sola: il primo tra la scadenza e l'ultimo giorno dei verbali richiesti. */
export function selfStopText(expiresAt: string, gates: readonly DelegationGateResponse[]): string {
  const expiry = validInstant(expiresAt) ? Date.parse(expiresAt) : Number.POSITIVE_INFINITY;
  const first = gates
    .map((gate) => ({ gate, day: gateLastDay(gate) }))
    .filter((item): item is { gate: DelegationGateResponse; day: string } => item.day !== null && Date.parse(endOfRomeDay(item.day)) < expiry)
    .sort((a, b) => a.day.localeCompare(b.day))[0];
  return first ? ` Si ferma già dopo il ${formatDate(first.day)}, quando scade il verbale di ${first.gate.gateKey}, se non ne firmi uno nuovo.` : '';
}

/** Le righe dell'anteprima e della conferma: che cosa potrà fare da solo, quanto, fino a quando. */
export function delegationTermsText(terms: DelegationTerms, gates: readonly DelegationGateResponse[]): string[] {
  return [
    'Il CEO aprirà da solo, senza chiedertelo, i compiti che propone.',
    `Per questi agenti: ${agentsText(terms.targetAgents)}.`,
    `Quanti: al più ${count(terms.maxPerDay, 'compito', 'compiti')} al giorno.`,
    `Quanto può impegnare: al più ${money(terms.maxCostCentsPerTask)} per compito e ${money(terms.plafondCents)} in tutto. Il plafond impegnato non si libera, nemmeno se annulli un compito.`,
    terms.heartbeatAllowed
      ? 'Battito: può lavorare su quei compiti e spendere per i modelli senza altre tue conferme, entro il tetto di ogni compito.'
      : 'Battito: non può spendere su quei compiti finché non li prendi in carico tu.',
    `Fino a quando: ${validInstant(terms.expiresAt) ? `${formatDateTime(terms.expiresAt)} (ora di Roma)` : FIX}.${selfStopText(terms.expiresAt, gates)}`,
    `Si ferma da sola anche con un No-Go, con l’arresto di emergenza e, per sempre, dopo ${count(terms.stopAfterCancelled, 'compito annullato', 'compiti annullati')} da te.`,
  ];
}

/** Deleghe scritte in una versione della policy, in una riga per la storia. */
export function policyDelegationsText(delegations: readonly DelegationResponse[]): string {
  if (delegations.length === 0) return 'Nessuna';
  return delegations
    .map(
      (item) =>
        `${delegationAgentName(item.agentKey)} può ${delegationActivityText(item.activity)} per ${agentsText(item.targetAgents)}, al più ${item.maxPerDay} al giorno e ${centsText(item.plafondCents)} in tutto, fino al ${formatDateTime(item.expiresAt)}${item.suspension ? ' (sospesa)' : ''}`,
    )
    .join('; ');
}

// ——— Modifica: allarga o restringe ———

export interface ChangeDirection {
  looser: string[];
  stricter: string[];
}

/** Aspetti che la modifica allarga e restringe rispetto alla delega in vigore. Solo un aiuto: classifica il Governor. */
export function delegationChangeDirection(current: DelegationTerms, next: DelegationTerms): ChangeDirection {
  const looser: string[] = [];
  const stricter: string[] = [];
  const added = next.targetAgents.filter((key) => !current.targetAgents.includes(key));
  const removed = current.targetAgents.filter((key) => !next.targetAgents.includes(key));
  if (added.length > 0) looser.push(`aggiunge ${agentsText(added)}`);
  if (removed.length > 0) stricter.push(`toglie ${agentsText(removed)}`);
  const compare = (name: string, from: number | string, to: number | string, show: (value: number | string) => string) => {
    if (typeof from !== 'number' || typeof to !== 'number' || from === to) return;
    (to > from ? looser : stricter).push(`${name} da ${show(from)} a ${show(to)}`);
  };
  compare('compiti al giorno', current.maxPerDay, next.maxPerDay, String);
  compare('tetto per compito', current.maxCostCentsPerTask, next.maxCostCentsPerTask, money);
  compare('plafond', current.plafondCents, next.plafondCents, money);
  compare('annullamenti prima dell’arresto', current.stopAfterCancelled, next.stopAfterCancelled, String);
  if (next.heartbeatAllowed !== current.heartbeatAllowed) (next.heartbeatAllowed ? looser : stricter).push(next.heartbeatAllowed ? 'ammette il battito' : 'non ammette più il battito');
  if (validInstant(next.expiresAt) && Date.parse(next.expiresAt) !== Date.parse(current.expiresAt)) {
    const later = Date.parse(next.expiresAt) > Date.parse(current.expiresAt);
    (later ? looser : stricter).push(`scadenza ${later ? 'più lontana' : 'più vicina'}: ${formatDateTime(next.expiresAt)}`);
  }
  return { looser, stricter };
}

export function directionText({ looser, stricter }: ChangeDirection): string {
  if (looser.length === 0 && stricter.length === 0) return 'Per ora non cambia nulla.';
  const parts = [looser.length > 0 ? `Allarga la delega: ${looser.join('; ')}.` : '', stricter.length > 0 ? `${looser.length > 0 ? 'Restringe' : 'Restringe la delega'}: ${stricter.join('; ')}.` : ''];
  const needs = looser.length > 0 ? 'Servono le evidenze e i verbali dei gate validi.' : 'Basta il motivo.';
  return [...parts.filter(Boolean), needs].join(' ');
}

export function delegationChangeConfirm(direction: ChangeDirection, lines: readonly string[]) {
  return {
    title: direction.looser.length > 0 ? 'Allargare la delega?' : 'Cambiare la delega?',
    message: `${directionText(direction)} Da adesso vale così:`,
    details: lines,
    confirmLabel: direction.looser.length > 0 ? 'Allarga la delega' : 'Salva la modifica',
  };
}

export function delegationGrantConfirm(lines: readonly string[]) {
  return {
    title: 'Concedere la delega al CEO?',
    message: 'Da adesso, finché non la sospendi o revochi:',
    details: lines,
    confirmLabel: 'Concedi la delega',
  };
}

export const SUSPEND_CONFIRM = {
  title: 'Sospendere la delega?',
  message: `Da subito il CEO non apre più compiti con questa delega; puoi riattivarla. ${AFTER_REVOKE_NOTE}`,
  confirmLabel: 'Sospendi',
} as const;
export const REVOKE_CONFIRM = {
  title: 'Revocare la delega?',
  message: `La delega finisce subito e non si riprende: per ripartire serve una concessione nuova. ${AFTER_REVOKE_NOTE}`,
  confirmLabel: 'Revoca la delega',
  danger: true,
} as const;
export const REACTIVATE_CONFIRM = {
  title: 'Riattivare la delega?',
  message: 'Il CEO torna ad aprire compiti da solo entro i limiti scritti qui. Conteggi e plafond ripartono da dove erano.',
  confirmLabel: 'Riattiva',
} as const;

/** Riattivazione spenta: il motivo; null se si può. */
export function reactivateBlockedText(delegation: Pick<DelegationStateResponse, 'missingGates' | 'expiresAt' | 'usage'>, evaluatedAt: string): string | null {
  if (delegation.usage.cancelledBeforeStop === 0) return 'La regola di arresto è scattata: riattivarla non servirebbe. Revocala e concedine una nuova.';
  if (Date.parse(delegation.expiresAt) <= Date.parse(evaluatedAt)) return 'È scaduta: riattivarla non servirebbe. Revocala e concedine una nuova.';
  if (delegation.missingGates.length > 0) return `Serve prima un verbale Go valido di ${delegation.missingGates.join(' e ')}.`;
  return null;
}

/** Distanza dall'arresto definitivo, dai conteggi dell'API. */
export function stopDistanceText(delegation: Pick<DelegationStateResponse, 'usage' | 'stopAfterCancelled'>): string {
  const { cancelled, cancelledBeforeStop } = delegation.usage;
  if (cancelledBeforeStop === 0) return `${countLabel(cancelled, 'annullato', 'annullati')} su ${delegation.stopAfterCancelled}: ferma per sempre`;
  return `${countLabel(cancelled, 'annullato', 'annullati')} su ${delegation.stopAfterCancelled}: ${
    cancelledBeforeStop === 1 ? 'ancora un annullamento e si ferma per sempre' : `ancora ${cancelledBeforeStop} annullamenti e si ferma per sempre`
  }`;
}

// ——— Usi ———

export const DELEGATION_USE_FILTERS: readonly FilterSpec[] = [{ param: 'uso', apiParam: 'outcome', values: ['allowed', 'denied'] }];
export const USE_OUTCOME: Readonly<Record<'allowed' | 'denied', Label & { filter: string }>> = {
  allowed: { label: 'Aperto', tone: 'success', filter: 'Aperti' },
  denied: { label: 'Non aperto', tone: 'neutral', filter: 'Non aperti' },
};

// ——— Riepilogo e Home ———

export function delegationsSummaryText(overview: DelegationsResponse): string {
  const held = overview.heldTasks.count > 0 ? `; ${countLabel(overview.heldTasks.count, 'compito fermo da prendere in carico', 'compiti fermi da prendere in carico')}` : '';
  if (!overview.policyValid) return `Policy non leggibile: nessuna delega vale${held}`;
  const delegation = overview.delegations[0];
  if (!delegation) return `Nessuna: il CEO è al grado A, osserva e suggerisce${held}`;
  return `Grado ${delegation.grade}: ${delegationState(delegation).label.toLowerCase()}${held}`;
}

/** Riga di «Da guardare»: solo compiti fermi in attesa della presa in carico o una delega ferma per la regola di arresto. */
export function delegationsWatch(overview: DelegationsResponse): { detail: string; href: string; hint: string; tone: 'warning' | 'danger' } | null {
  const stopped = overview.delegations.some((item) => item.invalid === 'STOP_RULE_REACHED');
  const held = overview.heldTasks.count;
  if (!stopped && held === 0) return null;
  const parts = [
    stopped ? 'Delega ferma per la regola di arresto' : null,
    held > 0 ? countLabel(held, 'compito aperto dal CEO è fermo: prendilo in carico', 'compiti aperti dal CEO sono fermi: prendili in carico') : null,
  ].filter((part): part is string => part !== null);
  return {
    detail: parts.join(' · '),
    href: held > 0 ? `${DELEGATIONS_HREF}#${HELD_TASKS_ANCHOR}` : DELEGATIONS_HREF,
    hint: stopped ? 'Per ripartire serve una concessione nuova' : 'Il battito non li tocca finché non decidi',
    tone: stopped ? 'danger' : 'warning',
  };
}

// ——— Esiti mostrati dopo il ricaricamento ———

export const DELEGATION_OUTCOMES = {
  concessa: { tone: 'success', text: 'Delega concessa. Vale dalle prossime proposte del CEO: i compiti già proposti aspettano ancora te.' },
  cambiata: { tone: 'success', text: 'Delega cambiata: vale da subito.' },
  sospesa: { tone: 'success', text: `Delega sospesa. ${AFTER_REVOKE_NOTE}` },
  riattivata: { tone: 'success', text: 'Delega riattivata: conteggi e plafond ripartono da dove erano.' },
  revocata: { tone: 'success', text: `Delega revocata. ${AFTER_REVOKE_NOTE}` },
  'versione-cambiata': {
    tone: 'error',
    text: 'La policy era cambiata nel frattempo: la tua modifica non è stata applicata. La pagina mostra ora la situazione aggiornata: rileggila e ripeti solo se serve ancora.',
  },
  'gia-concessa': { tone: 'error', text: 'C’era già una delega per questa attività: nulla è cambiato. La pagina la mostra qui sotto.' },
  'non-trovata': { tone: 'error', text: 'La delega non è più in vigore (revocata nel frattempo): nulla è cambiato.' },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;
export type DelegationOutcome = keyof typeof DELEGATION_OUTCOMES;

export function readDelegationOutcome(value: string | string[] | undefined): DelegationOutcome | null {
  return typeof value === 'string' && Object.hasOwn(DELEGATION_OUTCOMES, value) ? (value as DelegationOutcome) : null;
}

/** Rifiuti che dipendono dallo stato di adesso: si ricarica la pagina e si dice, senza ritentare. */
export function delegationConflictOutcome(code: string | undefined): DelegationOutcome | null {
  if (code === 'POLICY_VERSION_CONFLICT') return 'versione-cambiata';
  if (code === 'DELEGATION_EXISTS') return 'gia-concessa';
  if (code === 'DELEGATION_NOT_FOUND') return 'non-trovata';
  return null;
}
