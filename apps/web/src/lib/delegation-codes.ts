// Deleghe a gradi (puntata 80): ogni codice in parole, in un modulo foglia che etichette della policy, compiti e pagina
// delle deleghe condividono. Solo presentazione: i codici li decide il codice del server. delegation-labels.test.ts
// fallisce se un codice nuovo resta senza testo. Dei gate non si scrive mai un verdetto.
import type {
  DelegationDenyCodeValue,
  DelegationHoldCodeValue,
  DelegationInvalidCodeValue,
  DelegationPolicyErrorCode,
  DelegationUseCodeValue,
} from '@iconweave/contracts';

export interface CodeText {
  label: string;
  text: string;
}

/** Perché un uso è stato ammesso o negato (usi, compiti rimasti proposti, audit). */
export const DELEGATION_USE_TEXT: Readonly<Record<DelegationUseCodeValue, CodeText>> = {
  DELEGATION_ALLOWED: { label: 'Aperto con la delega', text: 'Il CEO ha aperto il compito entro i limiti della tua delega.' },
  EMERGENCY_STOP: { label: 'Arresto di emergenza', text: 'L’arresto di emergenza era attivo: nessuna delega si usa.' },
  POLICY_INVALID: { label: 'Policy non leggibile', text: 'La policy in vigore non era valida: in quel caso nessuna delega vale.' },
  DELEGATION_MISSING: { label: 'Nessuna delega', text: 'Nella policy in vigore non c’era una delega per aprire compiti.' },
  DELEGATION_SUSPENDED: { label: 'Delega sospesa', text: 'La delega era sospesa.' },
  DELEGATION_EXPIRED: { label: 'Delega scaduta', text: 'La delega era scaduta.' },
  GATE_MISSING: {
    label: 'Verbale del gate non valido',
    text: 'Mancava un verbale Go valido di un gate richiesto: mai firmato, No-Go, revisione scaduta o durata della delega finita.',
  },
  AGENT_OUT_OF_SCOPE: { label: 'Agente fuori dalla delega', text: 'Il compito era per un agente che la delega non comprende.' },
  CHECKS_FAILED: { label: 'Controlli non riusciti', text: 'La risposta del CEO non aveva i controlli in ordine: con un errore la delega non si usa.' },
  STOP_RULE_REACHED: {
    label: 'Regola di arresto',
    text: 'Hai annullato tanti compiti aperti con questa delega quanti ne ammette la regola di arresto: la delega è ferma per sempre.',
  },
  DAILY_LIMIT_REACHED: { label: 'Limite del giorno', text: 'Le aperture ammesse per quel giorno erano finite.' },
  TASK_COST_EXCEEDED: { label: 'Oltre il tetto del compito', text: 'Il costo del compito superava il tetto per compito della delega.' },
  PLAFOND_EXCEEDED: { label: 'Plafond finito', text: 'Quello che restava del plafond non bastava per il tetto di un altro compito.' },
};

export const DELEGATION_DENY_TEXT: Readonly<Record<DelegationDenyCodeValue, CodeText>> = DELEGATION_USE_TEXT;

/** Perché adesso una delega non vale. */
export const DELEGATION_INVALID_TEXT: Readonly<Record<DelegationInvalidCodeValue, CodeText>> = {
  DELEGATION_MISSING: { label: 'Non più in vigore', text: 'La delega non è più nella policy in vigore (revocata).' },
  DELEGATION_SUSPENDED: { label: 'Sospesa', text: 'L’hai sospesa: il CEO non apre compiti finché non la riattivi.' },
  DELEGATION_EXPIRED: { label: 'Scaduta', text: 'È scaduta: per proseguire revocala e concedine una nuova, oppure sposta la scadenza se resta entro la durata massima.' },
  GATE_MISSING: {
    label: 'Ferma per un gate',
    text: 'L’ultimo verbale di un gate richiesto non vale più (No-Go, revisione scaduta o durata della delega finita). Con un verbale Go nuovo riprende da sola.',
  },
  STOP_RULE_REACHED: {
    label: 'Ferma per la regola di arresto',
    text: 'Hai annullato tanti compiti aperti con questa delega quanti ne ammette la regola di arresto. È ferma per sempre: per ripartire revocala e concedine una nuova.',
  },
};

/** Perché il battito non tocca un compito aperto con una delega. */
export const DELEGATION_HOLD_TEXT: Readonly<Record<DelegationHoldCodeValue, CodeText>> = {
  DELEGATION_MISSING: { label: 'Delega revocata', text: 'La delega con cui il CEO l’ha aperto non è più in vigore.' },
  DELEGATION_SUSPENDED: { label: 'Delega sospesa', text: 'La delega con cui il CEO l’ha aperto è sospesa.' },
  DELEGATION_EXPIRED: { label: 'Delega scaduta', text: 'La delega con cui il CEO l’ha aperto è scaduta.' },
  GATE_MISSING: {
    label: 'Delega ferma per un gate',
    text: 'L’ultimo verbale di un gate richiesto dalla delega non vale più (No-Go, revisione scaduta o durata della delega finita).',
  },
  STOP_RULE_REACHED: { label: 'Delega ferma per la regola di arresto', text: 'La delega con cui il CEO l’ha aperto è ferma per sempre: hai annullato troppi dei suoi compiti.' },
  AGENT_OUT_OF_SCOPE: { label: 'Agente fuori dalla delega', text: 'Il compito è ora di un agente che la delega non comprende.' },
  HEARTBEAT_NOT_ALLOWED: { label: 'Battito non ammesso dalla delega', text: 'La delega lascia aprire il compito ma non ammette che il battito ci spenda.' },
};

/** Rifiuti di una modifica della policy che riguardano le deleghe. */
export const DELEGATION_POLICY_ERROR_TEXT: Readonly<Record<DelegationPolicyErrorCode, string>> = {
  DELEGATION_NOT_FOUND: 'La delega indicata non è nella policy in vigore.',
  DELEGATION_EXISTS: 'C’era già una delega per la stessa attività: va revocata prima di concederne una nuova.',
  DELEGATION_ACTIVITY_UNAVAILABLE: 'L’attività non è ancora realizzata: non si può delegare.',
  DELEGATION_AGENT_NOT_ALLOWED: 'Solo il CEO può ricevere una delega.',
  DELEGATION_EXPIRY_INVALID: 'La scadenza della delega non era nel futuro o superava la durata massima dalla concessione.',
  DELEGATION_STOP_RULE_LOCKED: 'La regola di arresto di una delega si può solo stringere: per allargarla serve una concessione nuova.',
  DELEGATION_GATE_MISSING: 'Mancava un verbale Go valido di un gate richiesto: senza, una delega non si concede, non si allarga e non si riattiva.',
};

/** Codici delle deleghe che l'audit può riportare come regola (`RULE_TEXT`); arresto e policy non valida hanno già la frase del Governor. */
export const DELEGATION_RULE_TEXT: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(DELEGATION_USE_TEXT)
      .filter(([code]) => code !== 'EMERGENCY_STOP' && code !== 'POLICY_INVALID')
      .map(([code, value]) => [code, value.text]),
  ),
  ...DELEGATION_POLICY_ERROR_TEXT,
};

const unknown = (code: string): CodeText => ({ label: code, text: 'Codice senza descrizione nell’interfaccia.' });
const lookup = (table: Readonly<Record<string, CodeText>>, code: string): CodeText =>
  Object.hasOwn(table, code) ? (table[code] as CodeText) : unknown(code);

export const delegationUseText = (code: string): CodeText => lookup(DELEGATION_USE_TEXT, code);
export const delegationInvalidText = (code: string): CodeText => lookup(DELEGATION_INVALID_TEXT, code);
export const delegationHoldText = (code: string): CodeText => lookup(DELEGATION_HOLD_TEXT, code);
