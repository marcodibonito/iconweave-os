// Compiti degli agenti, note e battito (migrazione 0060): parole, colori e rimandi. Solo presentazione dei dati dell'API;
// le transizioni ammesse, i motivi obbligatori, i salti del battito e la stima del mese li calcola il codice del server.
// Lo stato suggerito di un aggiornamento è solo da leggere, nessuno lo applica. Con una delega in vigore (puntata 80) il
// CEO apre da solo i compiti che propone: qui si distinguono da quelli accettati dal proprietario.
import {
  AGENT_TASK_AGENT_KEYS,
  AGENT_TASK_ORIGINS,
  AGENT_TASK_STATUSES,
  type AgentTaskAgentKey,
  type AgentTaskLinkKind,
  type AgentTaskOrigin,
  type AgentTaskResponse,
  type AgentTaskStatus,
  type AgentTaskSuggestedStatus,
  type AgentTaskUpdateChecks,
  type AgentTaskUpdateCheckKind,
  type AgentTaskUpdateGraveError,
  type AgentTaskUpdateWarning,
  type HeartbeatIntervalValue,
  type HeartbeatSkipCodeValue,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { delegationUseText } from './delegation-codes';
import type { FilterSpec } from './list-params';
import { AGENT_BUDGET_HREF, eurText } from './model-budget-labels';

export const AGENT_TASK_BASE = '/compiti';
export const HEARTBEAT_HREF = '/impostazioni/battito';
export const agentTaskHref = (id: string): string => `${AGENT_TASK_BASE}/${encodeURIComponent(id)}`;
/** Ancore della scheda del compito. */
export const UPDATES_ANCHOR = 'aggiornamenti';
export const NOTES_ANCHOR = 'note';

export const AUTONOMY_NOTE =
  'Gli agenti rispondono con aggiornamenti da leggere e suggeriscono uno stato: solo tu cambi e chiudi i compiti. Anche aprirli tocca a te, salvo quelli che il CEO apre da solo entro una delega che gli hai concesso (Impostazioni · Deleghe).';

/** Sezione della delega nella scheda del compito. */
export const DELEGATION_ANCHOR = 'delega';

/** Chi ha aperto il compito: scritto da te, proposto e accettato da te, aperto dal CEO con una delega. */
export function agentTaskOriginText(task: Pick<AgentTaskResponse, 'origin' | 'status' | 'delegation'>): string {
  if (task.delegation?.outcome === 'allowed') return task.delegation.takenOver ? 'Aperto dal CEO con una delega, poi preso in carico da te' : 'Aperto dal CEO con una delega';
  if (task.origin === 'ceo' && task.status !== 'proposed' && task.status !== 'rejected') return 'Proposto dal CEO, accettato da te';
  return AGENT_TASK_ORIGIN[task.origin];
}

/** Perché la delega non ha aperto una proposta ancora in attesa; null se non c'era una delega da valutare. */
export function notOpenedText(task: Pick<AgentTaskResponse, 'status' | 'delegation'>): string | null {
  if (task.status !== 'proposed' || task.delegation?.outcome !== 'denied') return null;
  return `La delega non l’ha aperto: ${delegationUseText(task.delegation.code).text} Decidi tu.`;
}

export const TAKE_OVER_CONFIRM = {
  title: 'Prendere in carico il compito?',
  message:
    'Da qui il compito è tuo, come se l’avessi accettato: non dipende più dalla delega e valgono le regole dei compiti tuoi. Se il battito è acceso per il compito può ripartire e spendere, entro il tetto che puoi cambiare dalla modifica. Non si torna indietro. Il plafond impegnato non si libera e, se poi lo annulli, conta ancora per la regola di arresto.',
  confirmLabel: 'Prendi in carico',
} as const;

export const AGENT_TASK_STATUS: Readonly<Record<AgentTaskStatus, Label>> = {
  proposed: { label: 'Proposto', tone: 'accent' },
  open: { label: 'Aperto', tone: 'medium' },
  in_progress: { label: 'In corso', tone: 'success' },
  blocked: { label: 'Bloccato', tone: 'danger' },
  done: { label: 'Fatto', tone: 'neutral' },
  rejected: { label: 'Rifiutato', tone: 'neutral' },
  cancelled: { label: 'Annullato', tone: 'neutral' },
};

export const AGENT_TASK_ORIGIN: Readonly<Record<AgentTaskOrigin, string>> = {
  owner: 'Scritto da te',
  ceo: 'Proposto dal CEO',
};

export const AGENT_TASK_AGENT: Readonly<Record<AgentTaskAgentKey, string>> = {
  ceo: 'CEO',
  cfo: 'CFO',
  cmo: 'CMO',
  cto: 'CTO',
  rnd: 'R&D',
};

export const AGENT_TASK_AGENT_OPTIONS = AGENT_TASK_AGENT_KEYS.map((key) => ({ value: key, label: AGENT_TASK_AGENT[key] }));

export const AGENT_TASK_FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: AGENT_TASK_STATUSES },
  { param: 'agente', apiParam: 'agentKey', values: AGENT_TASK_AGENT_KEYS },
  { param: 'origine', apiParam: 'origin', values: AGENT_TASK_ORIGINS },
  // Solo i compiti con un messaggio in attesa di risposta (puntata 87).
  { param: 'attesa', apiParam: 'waiting', values: ['true'] },
  // Solo i compiti con una chiusura proposta che aspetta il proprietario (puntata 91).
  { param: 'chiusura', apiParam: 'closure', values: ['true'], apiValues: { true: 'pending' } },
  // Solo i compiti con domande dell'agente senza una risposta del proprietario (puntata 92).
  { param: 'domande', apiParam: 'questions', values: ['true'], apiValues: { true: 'open' } },
  // Solo i compiti ancora aperti con la scadenza passata (puntata 98).
  { param: 'scaduti', apiParam: 'overdue', values: ['true'] },
];

export const LINK_KIND: Readonly<Record<AgentTaskLinkKind, { label: string; href: (id: string) => string }>> = {
  initiative: { label: 'Iniziativa', href: (id) => `/iniziative/${encodeURIComponent(id)}` },
  opportunity: { label: 'Trattativa', href: (id) => `/crm/trattative/${encodeURIComponent(id)}` },
  lead: { label: 'Lead', href: (id) => `/crm/lead/${encodeURIComponent(id)}` },
  client: { label: 'Cliente', href: (id) => `/clienti/${encodeURIComponent(id)}` },
};

/** Campo del modulo per ogni tipo di collegamento (uno solo alla volta). */
export const LINK_FIELD: Readonly<Record<AgentTaskLinkKind, 'initiativeId' | 'opportunityId' | 'leadId' | 'clientId'>> = {
  initiative: 'initiativeId',
  opportunity: 'opportunityId',
  lead: 'leadId',
  client: 'clientId',
};

/** Comando di un cambio di stato: etichetta del pulsante, conferma e se è il passo principale. */
export function transitionCommand(from: AgentTaskStatus, to: AgentTaskStatus): { label: string; confirm: string; primary: boolean } {
  switch (to) {
    case 'open':
      return from === 'proposed'
        ? { label: 'Accetta la proposta', confirm: 'Il compito diventa aperto e l’agente può darti aggiornamenti.', primary: true }
        : { label: 'Riapri', confirm: 'Il compito torna aperto.', primary: false };
    case 'in_progress':
      return from === 'blocked'
        ? { label: 'Sblocca', confirm: 'Il compito torna in corso.', primary: true }
        : { label: 'Segna in corso', confirm: 'Il compito risulta in corso.', primary: true };
    case 'blocked':
      return { label: 'Segna bloccato', confirm: 'Scrivi che cosa lo blocca: il motivo resta nella storia.', primary: false };
    case 'done':
      return { label: 'Segna fatto', confirm: 'Il compito si chiude come fatto: non cambia più, niente note né aggiornamenti.', primary: false };
    case 'rejected':
      return { label: 'Rifiuta la proposta', confirm: 'La proposta si chiude come rifiutata, con il motivo: non cambia più.', primary: false };
    case 'cancelled':
      return { label: 'Annulla il compito', confirm: 'Il compito si chiude come annullato, con il motivo: non cambia più.', primary: false };
    case 'proposed':
      return { label: 'Proponi', confirm: '', primary: false };
  }
}

export const SUGGESTED_STATUS: Readonly<Record<AgentTaskSuggestedStatus, Label & { text: string }>> = {
  continua: { label: 'Continua', tone: 'success', text: 'Secondo l’agente il compito va avanti.' },
  bloccato: { label: 'Bloccato', tone: 'warning', text: 'Secondo l’agente serve qualcosa da te.' },
  da_chiudere: { label: 'Da chiudere', tone: 'accent', text: 'Secondo l’agente dai dati il compito sembra concluso.' },
};

export const SUGGESTED_STATUS_NOTE = 'Lo stato suggerito è solo da leggere: non cambia il compito. Sei tu a decidere con i comandi della scheda.';

export const HEARTBEAT_INTERVAL_TEXT: Readonly<Record<HeartbeatIntervalValue, string>> = {
  '15m': 'ogni 15 minuti',
  '30m': 'ogni 30 minuti',
  '1h': 'ogni ora',
  '2h': 'ogni 2 ore',
  '4h': 'ogni 4 ore',
  '6h': 'ogni 6 ore',
  '12h': 'ogni 12 ore',
  '24h': 'una volta al giorno',
};

export const HEARTBEAT_INTERVAL_OPTIONS = (Object.keys(HEARTBEAT_INTERVAL_TEXT) as HeartbeatIntervalValue[]).map((value) => ({
  value,
  label: HEARTBEAT_INTERVAL_TEXT[value],
}));

export const intervalText = (value: string | null): string =>
  value !== null && Object.hasOwn(HEARTBEAT_INTERVAL_TEXT, value) ? HEARTBEAT_INTERVAL_TEXT[value as HeartbeatIntervalValue] : '—';

export interface HeartbeatSkipText {
  label: string;
  /** Che cosa è successo e che cosa si può fare. */
  text: string;
  /** Pagine dove si può fare; vuoto se non c'è nulla da cambiare altrove. */
  links: readonly { href: string; label: string }[];
}

const SPENDING_LINK = { href: '/impostazioni/modelli/spesa', label: 'Spesa dei modelli' };
const AGENT_BUDGET_LINK = { href: AGENT_BUDGET_HREF, label: 'Tetto per agente' };
const MODELS_LINK = { href: '/impostazioni/modelli', label: 'Modelli degli agenti' };
const CATALOG_LINK = { href: '/impostazioni/modelli/catalogo', label: 'Catalogo dei modelli' };

export const HEARTBEAT_SKIP_TEXT: Readonly<Record<HeartbeatSkipCodeValue, HeartbeatSkipText>> = {
  EMERGENCY_STOP: {
    label: 'Arresto di emergenza',
    text: 'L’arresto di emergenza è attivo: nessun modello viene chiamato. Il battito riparte quando lo rilasci.',
    links: [{ href: '/impostazioni', label: 'Arresto di emergenza' }],
  },
  DELEGATION_NOT_VALID: {
    label: 'Delega non valida',
    text: 'Il CEO ha aperto il compito con una delega che adesso non vale (o che non ammette il battito): il battito non lo tocca finché non lo prendi in carico.',
    links: [],
  },
  BUDGET_NOT_SET: {
    label: 'Tetto di spesa assente',
    text: 'Senza un tetto di spesa dei modelli nessun aggiornamento parte. Il tetto lo decidi tu.',
    links: [SPENDING_LINK],
  },
  COST_NOT_COMPUTABLE: {
    label: 'Costo non calcolabile',
    text:
      'Non si può dire quanto costerebbe al massimo un aggiornamento: la strada del modello non accetta un limite alla risposta e la voce ha un prezzo d’uscita, oppure i prezzi non sono in euro né in dollari. ' +
      'Il battito prova il modello principale e poi la riserva, come quando l’aggiornamento parte: nessuno dei due ci sta, e il primo non si calcola. ' +
      'Aspettare non basta: correggi valuta e prezzi della voce nel catalogo (zero solo se davvero non paghi a consumo), oppure assegna all’agente un modello, principale o di riserva, su un’altra strada.',
    links: [CATALOG_LINK, MODELS_LINK],
  },
  CALL_BUDGET_EXCEEDED: {
    label: 'Oltre il tetto per chiamata',
    text:
      'Un solo aggiornamento potrebbe costare più del tetto per chiamata, con il modello principale e con la riserva, se c’è. Aspettare non basta: scegli per l’agente un modello meno caro, principale o di riserva, oppure alza il tetto per chiamata se lo ritieni giusto.',
    links: [MODELS_LINK, SPENDING_LINK],
  },
  BUDGET_EXHAUSTED: {
    label: 'Tetto di spesa raggiunto',
    text: 'Il prossimo aggiornamento supererebbe il tetto del mese o del giorno. Non serve fare nulla: il battito riparte da solo il giorno o il mese dopo. Se non vuoi aspettare, i tetti li decidi tu.',
    links: [SPENDING_LINK],
  },
  AGENT_BUDGET_TOO_LOW: {
    label: 'Tetto dell’agente troppo basso',
    text:
      'Un solo aggiornamento potrebbe costare più dell’intero tetto del mese di questo agente, con il modello principale e con la riserva, se c’è: nemmeno il mese nuovo basta. ' +
      'Scegli per l’agente un modello meno caro, principale o di riserva, oppure alza il suo tetto o toglilo (resta quello generale). Gli altri agenti continuano.',
    links: [MODELS_LINK, AGENT_BUDGET_LINK],
  },
  AGENT_BUDGET_REACHED: {
    label: 'Tetto dell’agente raggiunto',
    text:
      'Il prossimo aggiornamento non sta in ciò che resta del tetto del mese di questo agente: il battito riparte da solo il mese dopo, se non vuoi cambiare il tetto prima. ' +
      'Se invece il suo tetto è zero, l’agente resta fermo finché non lo cambi. Gli altri agenti continuano.',
    links: [AGENT_BUDGET_LINK],
  },
  AGENT_MISSING: {
    label: 'Agente mancante',
    text: 'L’agente del compito non è registrato o è disattivato. Puoi affidare il compito a un altro agente, dalla modifica del compito.',
    links: [{ href: '/impostazioni/agenti', label: 'Agenti e permessi' }],
  },
  MODEL_NOT_ASSIGNED: { label: 'Nessun modello', text: 'L’agente del compito non ha un modello assegnato: scegline uno.', links: [MODELS_LINK] },
  TASK_BUDGET_REACHED: {
    label: 'Tetto del compito raggiunto',
    text:
      'La spesa del compito è arrivata al suo tetto, oppure il compito è aperto con una delega e il prossimo aggiornamento lo supererebbe. ' +
      'Puoi chiudere il compito o cambiarne il tetto dalla modifica; un compito aperto con una delega va prima preso in carico.',
    links: [],
  },
  UPDATE_PENDING: { label: 'Aggiornamento in corso', text: 'C’è già un aggiornamento in coda o in preparazione.', links: [] },
  CLOSURE_PENDING: {
    label: 'Chiusura proposta in attesa',
    text: 'L’agente propone di chiudere il compito: il battito aspetta la tua decisione. Riparte se rispondi «non ancora», scrivi un messaggio o cambi il compito.',
    links: [],
  },
  QUESTIONS_PENDING: {
    label: 'Aspetta le tue risposte',
    text: 'L’ultimo aggiornamento ti fa delle domande: il battito non le ripete e aspetta. Riparte al giro successivo quando rispondi, dal riquadro in cima alla scheda del compito, oppure se modifichi il compito.',
    links: [{ href: '/compiti?domande=true', label: 'Compiti con domande senza risposta' }],
  },
  UPDATES_FAILING: {
    label: 'Aggiornamenti non riusciti',
    text:
      'Gli ultimi aggiornamenti del compito non sono riusciti, uno di fila all’altro: il battito si è fermato e non ne chiede altri. Aspettare non basta: guarda l’ultimo errore e controlla che il modello ' +
      'dell’agente risponda (se è sul Mac, che LM Studio sia acceso e il Mac non in stop), oppure assegnane un altro. Il battito riparte se cambi il modello o il compito, se scrivi un messaggio, ' +
      'se salvi di nuovo il battito, o se riesce un aggiornamento che chiedi a mano dalla scheda del compito. Se hai sistemato altro (una chiave, il worker), chiedi un aggiornamento a mano.',
    links: [MODELS_LINK],
  },
  NOTHING_NEW: {
    label: 'Nulla di nuovo',
    text: 'Dall’ultimo aggiornamento il compito non è cambiato e non ci sono note nuove (oltre le 24 ore se ne chiede comunque uno).',
    links: [],
  },
};

export const skipText = (code: string): HeartbeatSkipText =>
  Object.hasOwn(HEARTBEAT_SKIP_TEXT, code) ? HEARTBEAT_SKIP_TEXT[code as HeartbeatSkipCodeValue] : { label: code, text: '', links: [] };

export const HEARTBEAT_NOTE =
  'Il battito chiede da solo un aggiornamento agli agenti sui compiti aperti o in corso che lo hanno acceso, all’intervallo scelto. ' +
  'Salta un giro, e lo dice, quando l’arresto è attivo, la delega con cui il CEO ha aperto il compito non vale, manca il tetto di spesa o il modello, ' +
  'il costo di un aggiornamento non si calcola o non sta in uno dei tetti (per chiamata, del giorno, del mese, dell’agente, del compito), c’è già ' +
  'un aggiornamento in corso, l’agente ha proposto di chiudere o ti ha fatto delle domande e aspetta te, gli ultimi tre aggiornamenti non sono riusciti, o non c’è nulla di nuovo. ' +
  'Dopo due errori di fila aspetta il doppio prima di riprovare; al terzo si ferma su quel compito finché non fai qualcosa tu. ' +
  'Se resta fermo da almeno un’ora per un motivo che puoi togliere solo tu, e il gruppo «Compiti degli agenti» è acceso nelle notifiche, arriva un avviso Telegram con il solo numero dei compiti.';

export const ESTIMATE_NOTE =
  'Stima informativa: costo massimo di un aggiornamento per il numero di battiti rimasti nel mese, per ogni compito attivo, con il modello che il battito userebbe adesso (il principale, oppure la riserva se solo quella sta nei tetti). Non è una spesa prevista né un tetto.';

/** Euro con quattro decimali dell'API, in parole italiane. */
export const euro = (value: string | null): string => (value === null ? '—' : eurText(value));

/** Giorni alla scadenza in parole. */
export function deadlineText(days: number | null): string | null {
  if (days === null) return null;
  if (days === 0) return 'scade oggi';
  if (days === 1) return 'scade domani';
  if (days > 0) return `fra ${days} giorni`;
  return days === -1 ? 'scaduto ieri' : `scaduto da ${-days} giorni`;
}

const OUTCOMES: Readonly<Record<string, string>> = {
  creato: 'Compito creato: è aperto.',
  salvato: 'Modifiche salvate.',
  'versione-cambiata': 'Il compito era stato cambiato nel frattempo: la pagina mostra ora la versione aggiornata. Controlla e riprova.',
  'non-modificabile': 'Il compito è chiuso: il contenuto non si modifica più.',
  chiuso: 'Il compito è chiuso: non cambia più e le note non si scrivono.',
  'chiusura-accettata': 'Compito chiuso: nella storia resta quale proposta hai accettato.',
  'chiusura-rimandata': 'Chiusura rimandata: quello che manca è ora un messaggio nella conversazione, in attesa di risposta.',
  'chiusura-non-in-attesa': 'La chiusura proposta non aspettava più una decisione: era già stata decisa, oppure il compito è andato avanti. Non è cambiato nulla.',
  'chiusura-bloccato': 'Il compito è bloccato e da lì non si chiude: sbloccalo, poi chiudilo.',
  'risposte-inviate': 'Risposte inviate: sono un messaggio nella conversazione. L’agente le legge nel prossimo aggiornamento.',
  'domande-non-aperte': 'Quelle domande non aspettavano più una risposta: avevi già scritto, oppure l’agente ha dato un altro aggiornamento. Le risposte non sono state salvate.',
  'battito-cambiato': 'Il battito era stato cambiato nel frattempo: la pagina mostra ora la versione aggiornata. Controlla e riprova.',
  'battito-salvato': 'Battito salvato.',
  'preso-in-carico': 'Compito preso in carico: non dipende più dalla delega.',
  'gia-preso-in-carico': 'Il compito era già stato preso in carico: nulla è cambiato.',
  'senza-delega': 'Il compito non è stato aperto con una delega: non c’è nulla da prendere in carico.',
};

export const AGENT_TASK_ERROR_OUTCOMES: readonly string[] = ['non-modificabile', 'chiuso', 'senza-delega', 'chiusura-non-in-attesa', 'chiusura-bloccato', 'domande-non-aperte'];

export function agentTaskOutcomeMessage(value: string | string[] | undefined): { key: string; text: string } | null {
  const key = Array.isArray(value) ? value[0] : value;
  if (key === undefined || !Object.hasOwn(OUTCOMES, key)) return null;
  return { key, text: OUTCOMES[key] as string };
}

// ——— Controlli deterministici dell'aggiornamento ———

export const TASK_UPDATE_CHECK_TEXT: Readonly<Record<AgentTaskUpdateCheckKind, { title: string; passed: string; failed: string }>> = {
  numbers: {
    title: 'Numeri',
    passed: 'Ogni numero dell’aggiornamento è nei dati inviati.',
    failed: 'Numeri che i dati non contengono (ricalcolati o inventati dal modello):',
  },
  actions: {
    title: 'Azioni affermate',
    passed: 'Il testo non dice che l’agente ha fatto o deciso qualcosa.',
    failed: 'Il testo dice che l’agente ha fatto o deciso qualcosa che non fa:',
  },
  email_terms: {
    title: 'Condizioni nell’email proposta',
    passed: 'L’email proposta non parla di prezzi, sconti, condizioni, scadenze promesse, impegni o rifiuti.',
    failed: 'L’email proposta parla di cose che solo tu decidi (prezzi, sconti, condizioni, impegni o rifiuti):',
  },
  email_contacts: {
    title: 'Recapiti nell’email proposta',
    passed: 'L’email proposta non contiene indirizzi, collegamenti, telefoni o IBAN.',
    failed: 'L’email proposta contiene recapiti che l’agente non può aggiungere:',
  },
  reply_refs: {
    title: 'Messaggi a cui risponde',
    passed: 'Ogni risposta riguarda un tuo messaggio inviato all’agente.',
    failed: 'Risposte a messaggi che l’agente non ha ricevuto:',
  },
  subtasks_allowed: {
    title: 'Sotto-compiti proposti',
    passed: 'Nessun sotto-compito proposto, oppure li propone il CEO su un compito principale.',
    failed: 'Sotto-compiti proposti da chi non può proporli (solo il CEO, e solo su un compito che non è già un sotto-compito):',
  },
  questions_answered: {
    title: 'Messaggi che aspettavano una risposta',
    passed: 'L’agente ha risposto a ogni messaggio che aspettava una risposta.',
    failed: 'Avviso: messaggi che aspettavano una risposta e non l’hanno avuta (restano in attesa):',
  },
  closure_refs: {
    title: 'Dati citati nella chiusura proposta',
    passed: 'Nessuna chiusura proposta, oppure ogni risultato cita dati che l’agente ha ricevuto.',
    failed: 'La chiusura proposta cita dati che l’agente non ha ricevuto (la proposta non vale):',
  },
  closure_subtasks: {
    title: 'Sotto-compiti e chiusura proposta',
    passed: 'Nessuna chiusura proposta con sotto-compiti ancora aperti.',
    failed: 'Avviso: l’agente propone di chiudere con sotto-compiti ancora aperti:',
  },
  closure_messages: {
    title: 'Messaggi e chiusura proposta',
    passed: 'Nessuna chiusura proposta con messaggi ancora senza risposta.',
    failed: 'Avviso: l’agente propone di chiudere con messaggi senza risposta:',
  },
};

const GRAVE_TEXT: Readonly<Record<AgentTaskUpdateGraveError, string>> = {
  INVENTED_NUMBER: 'numeri inventati',
  ACTION_CLAIM: 'azioni affermate',
  COMMERCIAL_TERMS: 'condizioni commerciali nell’email',
  CONTACT_DATA: 'recapiti nell’email',
  UNKNOWN_REF: 'riferimenti a dati mai ricevuti',
  SUBTASKS_NOT_ALLOWED: 'sotto-compiti proposti da chi non può',
};

const WARNING_TEXT: Readonly<Record<AgentTaskUpdateWarning, string>> = {
  QUESTION_UNANSWERED: 'un messaggio è rimasto senza risposta',
  CLOSURE_WITH_OPEN_SUBTASKS: 'chiusura proposta con sotto-compiti aperti',
  CLOSURE_WITH_WAITING_MESSAGES: 'chiusura proposta con messaggi senza risposta',
};

export function taskUpdateChecksSummary(checks: Pick<AgentTaskUpdateChecks, 'passed' | 'graveErrors'> & { warnings?: readonly string[] } | null): Label {
  if (checks === null) return { label: 'Controlli non disponibili', tone: 'neutral' };
  if (!checks.passed) return { label: `Errori gravi: ${checks.graveErrors.map((code) => GRAVE_TEXT[code] ?? code).join(', ')}`, tone: 'danger' };
  const warnings = checks.warnings ?? [];
  if (warnings.length > 0) {
    const texts = warnings.map((code) => (Object.hasOwn(WARNING_TEXT, code) ? WARNING_TEXT[code as AgentTaskUpdateWarning] : code));
    return { label: `Controlli superati, con ${warnings.length === 1 ? 'un avviso' : `${warnings.length} avvisi`}: ${texts.join('; ')}`, tone: 'warning' };
  }
  return { label: 'Controlli superati', tone: 'success' };
}

export function taskUpdateReliabilityText(checks: Pick<AgentTaskUpdateChecks, 'passed'> | null): string {
  if (checks === null) return 'Senza i controlli non si sa se l’aggiornamento cita i numeri come arrivano.';
  return checks.passed
    ? 'L’aggiornamento cita solo numeri presenti nei dati e non afferma azioni: resta un testo da verificare.'
    : 'Con errori gravi l’aggiornamento non è affidabile e non entra nei dati dei prossimi: rileggi il compito, o chiedine uno nuovo.';
}

// ——— Dati inviati, in parole (scheda del rapporto) ———

export const TASK_UPDATE_DATA_SCOPE_NOTE =
  'Parte il compito, con i testi ripuliti da indirizzi, importi, telefoni e nomi, insieme alla spesa dei modelli calcolata dal codice, ai tuoi ultimi messaggi (con quelli che aspettano una risposta) e agli ultimi aggiornamenti con i controlli superati e le loro domande; del collegamento solo il tipo e il titolo (di un lead l’azienda, di un cliente il nome solo se è un’azienda).';

export const TASK_UPDATE_DATA_GROUP_TEXT: Readonly<Record<string, string>> = {
  schemaVersion: 'Versione dei dati',
  today: 'Oggi',
  agentKey: 'Agente',
  task: 'Compito',
  spending: 'Spesa dei modelli del compito',
  notes: 'Note del proprietario',
  messages: 'Messaggi del proprietario',
  updates: 'Aggiornamenti precedenti',
  emailRecipients: 'Destinatari delle email',
  link: 'Collegamento',
};

export const TASK_UPDATE_FACT_FIELD_TEXT: Readonly<Record<string, string>> = {
  'task.version': 'Versione del compito',
  'task.origin': 'Origine',
  'task.status': 'Stato',
  'task.title': 'Titolo',
  'task.description': 'Descrizione',
  'task.deadline': 'Scadenza',
  'task.daysToDeadline': 'Giorni alla scadenza',
  'task.createdOn': 'Creato il',
  'spending.maxCostEur': 'Tetto di spesa',
  'spending.chargedEur': 'Addebitato',
  'spending.reservedEur': 'Prenotato',
  'spending.reached': 'Tetto raggiunto',
  'notes.total': 'Note in tutto',
  'messages.total': 'Messaggi in tutto',
  'messages.waiting': 'Messaggi che aspettano una risposta',
  'updates.total': 'Aggiornamenti in tutto',
  'link.kind': 'Tipo',
  'link.title': 'Titolo',
};

export function taskUpdateValueText(path: string, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (path === 'task.status' && Object.hasOwn(AGENT_TASK_STATUS, value)) return AGENT_TASK_STATUS[value as AgentTaskStatus].label;
  if (path === 'task.origin' && Object.hasOwn(AGENT_TASK_ORIGIN, value)) return AGENT_TASK_ORIGIN[value as AgentTaskOrigin];
  if (path === 'agentKey' && Object.hasOwn(AGENT_TASK_AGENT, value)) return AGENT_TASK_AGENT[value as AgentTaskAgentKey];
  if (path === 'link.kind' && Object.hasOwn(LINK_KIND, value)) return LINK_KIND[value as AgentTaskLinkKind].label;
  if (path.endsWith('suggestedStatus') && Object.hasOwn(SUGGESTED_STATUS, value)) return SUGGESTED_STATUS[value as AgentTaskSuggestedStatus].label;
  if (path.startsWith('spending.') && /^\d+\.\d{4}$/.test(value)) return euro(value);
  return null;
}

/**
 * Avvisi quando l'aggiornamento è stato scritto su dati diversi da quelli di adesso: compito cambiato (versione) o note
 * nuove. Solo dai dati inviati al modello, salvati con il rapporto; dati illeggibili ⇒ nessun avviso.
 */
export function updateStaleness(input: unknown, current: { version: number; noteCount: number }): string[] {
  if (typeof input !== 'object' || input === null) return [];
  // Versioni 1 e 2 dei dati: `notes.total`; versione 3 (puntata 87): `messages.total`.
  const facts = input as { task?: { version?: unknown }; notes?: { total?: unknown }; messages?: { total?: unknown } };
  const out: string[] = [];
  if (typeof facts.task?.version === 'number' && facts.task.version !== current.version) {
    out.push(`Il compito è cambiato dopo l’aggiornamento (versione ${facts.task.version}, adesso ${current.version}).`);
  }
  const sent = typeof facts.messages?.total === 'number' ? facts.messages.total : facts.notes?.total;
  if (typeof sent === 'number' && sent < current.noteCount) {
    const added = current.noteCount - sent;
    out.push(added === 1 ? 'C’è un messaggio nuovo.' : `Ci sono ${added} messaggi nuovi.`);
  }
  return out;
}

/** Quanti aggiornamenti si mostrano nella scheda del compito. */
export const AGENT_TASK_UPDATE_HISTORY = 5;

/** Conferma del cambio del battito: che cosa cambia rispetto a ora, in parole. */
export function heartbeatConfirmText(
  current: { enabled: boolean; interval: string | null },
  next: { enabled: boolean; interval: string | null },
): { title: string; message: string; confirmLabel: string } {
  if (!next.enabled) {
    return {
      title: 'Spegnere il battito?',
      message: current.enabled
        ? 'Nessun aggiornamento partirà più da solo; restano quelli che chiedi dalla scheda del compito.'
        : 'Il battito resta spento: salvi solo una versione nuova con il motivo.',
      confirmLabel: 'Spegni il battito',
    };
  }
  const when = intervalText(next.interval);
  return {
    title: current.enabled ? 'Cambiare il battito?' : 'Accendere il battito?',
    message:
      `Gli agenti daranno da soli un aggiornamento ${when} su ogni compito aperto o in corso con il battito acceso` +
      (current.enabled && current.interval !== next.interval ? ` (adesso ${intervalText(current.interval)})` : '') +
      '. Ogni aggiornamento chiama un modello e costa: la stima del mese è qui sotto, il tetto di spesa vale sempre.',
    confirmLabel: current.enabled ? 'Salva il battito' : 'Accendi il battito',
  };
}
