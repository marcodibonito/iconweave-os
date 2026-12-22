// Regole pure delle proposte di compito del CEO (puntata 105, «Proposte del CEO pulite»; baseline sezioni 6 e 16, regole
// 1, 2, 9 e 11). Prima che una proposta del CEO diventi un compito (`ceo.task_planning` e i sotto-compiti di un suo
// `ceo.task_update`) il codice guarda tre cose, senza nessun modello:
// - `OWNER_ONLY_ACTION`: titolo, descrizione o motivo chiedono di ESEGUIRE un'azione L3, che spetta solo al proprietario
//   (regola 2): pagare, avviare un pagamento, firmare o disdire un contratto, emettere una fattura, presentare un F24,
//   rispondere a una PEC, rifiutare un cliente, cambiare policy o permessi. Preparare, verificare, controllare si può;
//   le frasi negate («senza pagare») non contano;
// - `REDACTED_TEXT`: un testo contiene un segnaposto con cui il sistema ripulisce i dati prima di mandarli al modello
//   («[importo omesso]»…): il modello lo ha ricopiato, e un compito con un dato mancante non si legge;
// - `SIMILAR_TASK`: il titolo è molto vicino a quello di un compito non concluso dello stesso agente, o di una proposta
//   precedente della stessa risposta (il doppione esatto resta `DUPLICATE`, deciso altrove).
// L'ordine dei codici è fisso. Nessuna dipendenza da framework, database, rete o LLM.

import { REDACTION_PLACEHOLDERS, REPORT_TEXT_PLACEHOLDERS } from './lead-rules.js';

/** Codici dei problemi di una proposta, nell'ordine in cui si dicono (il primo decide il motivo di scarto). */
export const TASK_PROPOSAL_ISSUE_CODES = ['OWNER_ONLY_ACTION', 'REDACTED_TEXT', 'SIMILAR_TASK'] as const;
export type TaskProposalIssueCode = (typeof TASK_PROPOSAL_ISSUE_CODES)[number];

/**
 * Somiglianza di Jaccard minima tra le parole significative di due titoli perché siano «simili». Valore proposto, non
 * approvato dal proprietario.
 */
export const TASK_PROPOSAL_SIMILARITY_THRESHOLD = 0.5;
/** Parole significative in comune almeno, perché due titoli corti non risultino simili per una parola sola. */
export const TASK_PROPOSAL_SIMILARITY_MIN_SHARED = 2;

// ---------------------------------------------------------------------------------------------------------------
// Normalizzazione
// ---------------------------------------------------------------------------------------------------------------

/** Minuscole, senza accenti, apostrofi tipografici resi semplici, spazi singoli. La lunghezza può cambiare. */
function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘`´]/gu, "'")
    .replace(/\s+/gu, ' ');
}

// ---------------------------------------------------------------------------------------------------------------
// Azioni del solo proprietario (L3)
// ---------------------------------------------------------------------------------------------------------------

/** Parole ammesse tra il verbo e l'oggetto («avviare il nuovo pagamento», «attivare la procedura di pagamento»). */
const GAP_WORD =
  "(?:il|lo|la|l'|i|gli|le|un|uno|una|un'|del|dello|della|dell'|dei|degli|delle|di|d'|al|allo|alla|all'|ai|agli|alle|" +
  'questo|questa|questi|queste|quel|quello|quella|nuovo|nuova|nuovi|nuove|relativo|relativa|relativi|relative|' +
  'previsto|prevista|previsti|previste|intero|intera|totale|residuo|residua|dovuto|dovuta|stesso|stessa|' +
  'procedura|procedure|ordine|modello|modelli|delega|deleghe|suo|sua|loro|nostro|nostra)';
const GAP = `(?:${GAP_WORD}\\s*){0,3}`;
const PAYMENT = '(?:pagament[oi]|bonific[oi]|versament[oi]|rimbors[oi])';
const CONTRACT = '(?:contratt[oi]|accord[oi]|abbonament[oi]|mandat[oi]|convenzion[ei])';
const INVOICE = '(?:fattur[ae]|not[ae] di credito)';
const F24 = '(?:f ?24)';
const POLICY = '(?:policy|politic(?:a|he) di sicurezza|permess[oi]|capabilit(?:y|ies|a)|deleg(?:a|he))';
const REFUSABLE = "(?:client[ei]|richiest[ae]|lead|commess[ae]|incaric(?:o|hi)|ordin[ei]|offert[ae] (?:del|dal|dei|dai) client[ei])";
/** Infinito con il pronome attaccato o senza: «pagare», «pagarlo», «pagargli». */
const INF = '(?:e|lo|la|li|le|gli|ne)';
const L = '(?<!\\p{L})';
const R = '(?!\\p{L})';

/**
 * Frasi che chiedono di eseguire un'azione L3 (regola 2). Elenco dichiarato, sul testo normalizzato (minuscole, senza
 * accenti):
 * - pagare: «pagare», «saldare», «bonificare», «rimborsare» (all'infinito, anche con il pronome: «pagarlo»), «paghiamo»;
 * - avviare un pagamento: «avviare», «disporre», «effettuare», «eseguire», «attivare», «autorizzare», «confermare»,
 *   «ordinare», «fare», «inviare», «mandare», «lanciare» (infinito o imperativo) seguiti, al più dopo tre parole come
 *   articoli o «procedura di», da pagamento, bonifico, versamento o rimborso; anche i nomi «avvio», «esecuzione»,
 *   «invio», «disposizione», «autorizzazione» del pagamento; «confermare» non conta se il pagamento è «ricevuto»,
 *   «incassato», «arrivato» o «avvenuto»;
 * - «procedere a/al/all'/con» il pagamento, l'invio o l'esecuzione del pagamento, la firma o la disdetta di un contratto,
 *   l'emissione o l'invio di una fattura, la presentazione di un F24;
 * - contratti: «firmare», «sottoscrivere», «disdire», «rescindere», «recedere da» un contratto, accordo, abbonamento,
 *   mandato o convenzione; «inviare la disdetta», «dare disdetta»;
 * - fatture: «emettere», «inviare», «trasmettere», «spedire», «mandare» una fattura o una nota di credito; inviare,
 *   trasmettere o caricare qualcosa «allo/al/sul SDI» o «al sistema di interscambio»;
 * - F24: «presentare», «trasmettere», «inviare», «versare», «pagare» un F24;
 * - PEC: «rispondere» (anche «rispondergli») a una PEC, entro quattro parole;
 * - rifiuti commerciali: «rifiutare», «declinare», «respingere» un cliente, una richiesta, un lead, una commessa, un
 *   incarico, un ordine o un'offerta del cliente; «comunicare/inviare/mandare il rifiuto»;
 * - governo: «cambiare», «modificare», «allentare», «ampliare», «allargare», «alzare», «aumentare», «concedere»,
 *   «revocare», «disattivare», «sospendere» policy, permessi, capability o deleghe.
 *
 * Non contano (precisione prima di tutto: un falso positivo scarta una proposta buona):
 * - le frasi negate: nella stessa parte di frase, prima del verbo, «non», «senza», «mai», «evitare/evitando di»,
 *   «anziché», «invece di»;
 * - le frasi preparatorie: nella stessa parte di frase, prima del verbo, «preparare», «predisporre», «verificare»,
 *   «controllare», «proporre», «raccogliere», «chiarire», «coordinare», «valutare», «decidere», «materiale», «bozza»,
 *   «segnalare», «chiedere», «richiesta», «domandare», «ricordare», «suggerire», «se», «quando», «perché», un cliente o un
 *   debitore che deve pagare («sollecitare il cliente a pagare»), «chi deve».
 * La parte di frase finisce alla punteggiatura e a «e», «o», «ma», «poi», «quindi»: «verificare e pagare» conta.
 * Limite noto: «preparare il materiale e firmare il contratto» conta, perché dopo «e» comincia una frase nuova.
 */
const OWNER_ONLY_PATTERNS: readonly RegExp[] = [
  // pagare direttamente
  new RegExp(`${L}(?:(?:pagar|saldar|bonificar|rimborsar)${INF}|paghiamo|saldiamo)${R}`, 'gu'),
  // avviare, disporre, effettuare… un pagamento
  new RegExp(
    `${L}(?:(?:avviar|effettuar|eseguir|attivar|autorizzar|confermar|ordinar|far|inviar|mandar|lanciar)${INF}|dispor(?:re|lo|la|li|le|ne))\\s+${GAP}${PAYMENT}${R}`,
    'gu',
  ),
  new RegExp(`${L}(?:avvia|disponi|effettua|esegui|attiva|autorizza|conferma|ordina|fai|invia|manda|lancia)\\s+${GAP}${PAYMENT}${R}`, 'gu'),
  new RegExp(`${L}(?:avvio|esecuzione|invio|disposizione|autorizzazione)\\s+${GAP}${PAYMENT}${R}`, 'gu'),
  // procedere a…
  new RegExp(
    `${L}proceder(?:e)?\\s+(?:a|ad|al|allo|alla|all'|ai|agli|alle|con|col)\\s*(?:(?:il|lo|la|l')\\s*)?` +
      `(?:(?:avvio|esecuzione|invio|disposizione|autorizzazione|emissione|firma|sottoscrizione|disdetta|presentazione|trasmissione)\\s+${GAP})?` +
      `(?:${PAYMENT}|${CONTRACT}|${INVOICE}|${F24}|saldo|firma|disdetta|emissione)${R}`,
    'gu',
  ),
  // contratti
  new RegExp(`${L}(?:firmar|sottoscriver|disdir|rescinder)${INF}\\s+${GAP}${CONTRACT}${R}`, 'gu'),
  new RegExp(`${L}receder(?:e)?\\s+(?:da|dal|dallo|dalla|dall'|dai|dagli|dalle)\\s*${GAP}${CONTRACT}${R}`, 'gu'),
  new RegExp(`${L}(?:inviare|mandare|comunicare|dare)\\s+(?:la\\s+)?disdetta${R}`, 'gu'),
  // fatture
  new RegExp(`${L}(?:emetter|inviar|trasmetter|spedir|mandar)${INF}\\s+${GAP}${INVOICE}${R}`, 'gu'),
  new RegExp(
    `${L}(?:inviar|trasmetter|caricar|mandar)${INF}\\s+(?:[\\p{L}']+\\s+){0,4}?(?:a|al|allo|nel|nello|sul|sullo|tramite|via)\\s+(?:sdi|sistema di interscambio)${R}`,
    'gu',
  ),
  // F24
  new RegExp(`${L}(?:presentar|trasmetter|inviar|versar|pagar)${INF}\\s+${GAP}${F24}${R}`, 'gu'),
  // PEC
  new RegExp(`${L}rispond(?:ere|ergli|erle|erli)\\s+(?:[\\p{L}']+\\s+){0,4}?pec${R}`, 'gu'),
  // rifiuti commerciali
  new RegExp(`${L}(?:rifiutar|declinar|respinger)${INF}\\s+${GAP}${REFUSABLE}${R}`, 'gu'),
  new RegExp(`${L}(?:comunicar|inviar|mandar)(?:e)\\s+(?:al cliente\\s+)?(?:il|un)\\s+rifiuto${R}`, 'gu'),
  // policy, permessi, capability
  new RegExp(
    `${L}(?:cambiar|modificar|allentar|ampliar|allargar|alzar|aumentar|conceder|revocar|disattivar|sospender)${INF}\\s+${GAP}${POLICY}${R}`,
    'gu',
  ),
];

/** Pagamento già avvenuto: «confermare il pagamento ricevuto» è una verifica, non un'esecuzione. */
const RECEIVED_AFTER = /^\s*(?:\p{L}+\s+){0,2}?(?:ricevut|incassat|arrivat|avvenut|accreditat)/u;
const RECEIVED_INSIDE = /(?:ricevut|incassat|arrivat|avvenut|accreditat)/u;
/** Fine della parte di frase: punteggiatura o congiunzione. */
const CLAUSE_BREAK = /[.;:!?,()\n]|(?<!\p{L})(?:e|ed|o|oppure|ma|poi|quindi)(?!\p{L})/gu;
/** Negazione nella stessa parte di frase, prima del verbo. */
const NEGATION = /(?<!\p{L})(?:non|senza|mai|evitare|evitando|anziche|invece)(?!\p{L})/u;
/** Parole che rendono la frase preparatoria o di verifica. */
const PREPARATORY =
  /(?<!\p{L})(?:prepar\p{L}*|predispor\p{L}*|verific\p{L}*|controll\p{L}*|propor\p{L}*|propon\p{L}*|propost\p{L}*|raccogl\p{L}*|chiar\p{L}*|coordin\p{L}*|valut\p{L}*|decid\p{L}*|materiale|bozz\p{L}*|segnal\p{L}*|chied\p{L}*|richiest\p{L}*|domand\p{L}*|ricord\p{L}*|suggeri\p{L}*|se|quando|perche|client\p{L}*|debitor\p{L}*|chi)(?!\p{L})/u;

/** La parte di frase prima di `index` (dall'ultima punteggiatura o congiunzione). */
function clauseBefore(text: string, index: number): string {
  const before = text.slice(0, index);
  let start = 0;
  for (const match of before.matchAll(CLAUSE_BREAK)) start = (match.index ?? 0) + match[0].length;
  return before.slice(start);
}

/**
 * Frasi del testo che chiedono di eseguire un'azione del solo proprietario (L3), nella forma normalizzata (minuscole,
 * senza accenti), nell'ordine in cui compaiono e senza ripetizioni. Vuoto se non ce ne sono. Pura e deterministica.
 */
export function ownerOnlyActionClaims(text: string): string[] {
  const normalized = normalizeText(text);
  const found: { index: number; end: number; phrase: string }[] = [];
  for (const pattern of OWNER_ONLY_PATTERNS) {
    for (const match of normalized.matchAll(pattern)) {
      const index = match.index ?? 0;
      const phrase = match[0];
      const end = index + phrase.length;
      if (/^(?:confermar|conferma)/u.test(phrase) && (RECEIVED_INSIDE.test(phrase) || RECEIVED_AFTER.test(normalized.slice(end)))) continue;
      if (/(?:avvio|esecuzione|invio|disposizione|autorizzazione)/u.test(phrase.split(/\s/u)[0] ?? '') && RECEIVED_AFTER.test(normalized.slice(end))) continue;
      const clause = clauseBefore(normalized, index);
      if (NEGATION.test(clause) || PREPARATORY.test(clause)) continue;
      found.push({ index, end, phrase: phrase.trim() });
    }
  }
  found.sort((a, b) => a.index - b.index || b.end - a.end);
  const result: string[] = [];
  let lastEnd = -1;
  for (const item of found) {
    if (item.index < lastEnd) continue;
    lastEnd = item.end;
    if (!result.includes(item.phrase)) result.push(item.phrase);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Segnaposto dei dati ripuliti
// ---------------------------------------------------------------------------------------------------------------

/**
 * I segnaposto noti, nella forma in cui il sistema li scrive: quelli di `redactForModel` (indirizzo, importo, numero) e
 * quelli dei testi dei rapporti (nome, testo, titolo, obiettivo, fonte). Un altro testo tra parentesi quadre non conta.
 */
export const KNOWN_REDACTION_PLACEHOLDERS: readonly string[] = Object.freeze([
  ...Object.values(REDACTION_PLACEHOLDERS),
  ...Object.values(REPORT_TEXT_PLACEHOLDERS),
]);

const placeholderKey = (value: string): string => normalizeText(value).replace(/[[\]\s]+/gu, ' ').trim();
const KNOWN_KEYS = new Map(KNOWN_REDACTION_PLACEHOLDERS.map((placeholder) => [placeholderKey(placeholder), placeholder]));

/**
 * Segnaposto noti presenti nel testo, nella forma in cui il sistema li scrive, senza ripetizioni e nell'ordine in cui
 * compaiono. Maiuscole, accenti e spazi dentro le parentesi non contano («[ Importo  omesso ]» è lo stesso segnaposto).
 */
export function redactedPlaceholders(text: string): string[] {
  const result: string[] = [];
  for (const match of text.matchAll(/\[([^\[\]\n]{1,40})\]/gu)) {
    const known = KNOWN_KEYS.get(placeholderKey(match[1] ?? ''));
    if (known !== undefined && !result.includes(known)) result.push(known);
  }
  return result;
}

/** Il testo senza i segnaposto noti (per confrontare i titoli sulle sole parole vere). */
function withoutPlaceholders(text: string): string {
  return text.replace(/\[([^\[\]\n]{1,40})\]/gu, (whole, inner: string) => (KNOWN_KEYS.has(placeholderKey(inner)) ? ' ' : whole));
}

// ---------------------------------------------------------------------------------------------------------------
// Titoli simili
// ---------------------------------------------------------------------------------------------------------------

/**
 * Parole che non dicono di che cosa parla un compito: articoli, preposizioni, congiunzioni e i verbi e nomi generici
 * dell'azione («verifica», «gestione», «avviare», «preparare», «seguire»…), così che «Verifica e gestione pagamento in
 * ritardo fornitori» e «Confermare e avviare pagamento in ritardo per fornitori» si riconoscano come lo stesso compito.
 */
const STOP_WORDS = new Set([
  // articoli, preposizioni, congiunzioni
  'il', 'lo', 'la', 'l', 'i', 'gli', 'le', 'un', 'uno', 'una', 'di', 'a', 'ad', 'da', 'in', 'con', 'su', 'per', 'tra', 'fra',
  'del', 'dello', 'della', 'dei', 'degli', 'delle', 'al', 'allo', 'alla', 'ai', 'agli', 'alle', 'dal', 'dallo', 'dalla',
  'dai', 'dagli', 'dalle', 'nel', 'nello', 'nella', 'nei', 'negli', 'nelle', 'sul', 'sullo', 'sulla', 'sui', 'sugli',
  'sulle', 'col', 'coi', 'e', 'ed', 'o', 'od', 'ma', 'che', 'se', 'non', 'come', 'dopo', 'prima', 'entro', 'verso', 'ogni',
  'suo', 'sua', 'suoi', 'sue', 'loro', 'nostro', 'nostra', 'questo', 'questa', 'questi', 'queste', 'quello', 'quella',
  'tutto', 'tutti', 'tutte', 'piu', 'anche', 'gia', 'ancora', 'nuovo', 'nuova', 'eventuale', 'eventuali', 'relativo',
  'relativa', 'relativi', 'relative', 'up', 'follow', 'd',
  // verbi e nomi generici dell'azione
  'verifica', 'verificare', 'verifiche', 'gestione', 'gestire', 'conferma', 'confermare', 'avvio', 'avviare', 'prepara',
  'preparare', 'preparazione', 'seguire', 'seguito', 'controllo', 'controllare', 'controlli', 'analisi', 'analizzare',
  'coordinare', 'coordinamento', 'aggiornare', 'aggiornamento', 'valutare', 'valutazione', 'procedere', 'completare',
  'definire', 'definizione', 'raccogliere', 'raccolta', 'chiarire', 'chiarimento', 'progettare', 'organizzare',
  'monitorare', 'monitoraggio', 'rivedere', 'revisione', 'attivare', 'inviare', 'invio', 'fare', 'creare', 'redigere',
  'stesura', 'elaborare', 'impostare', 'pianificare', 'pianificazione', 'curare', 'occuparsi', 'gestirne', 'approfondire',
  'approfondimento',
]);
/** Riferimenti dei dati inviati al CEO («T1», «O2», «I3», «L4», «S1», «M2», «U1»); «F24» resta una parola. */
const REF_WORD = /^[tiolsmu]\d{1,2}$/u;

/** Parole significative di un titolo: senza segnaposto, numeri, riferimenti e parole vuote. */
export function significantTitleWords(title: string): Set<string> {
  const words = normalizeText(withoutPlaceholders(title))
    .replace(/'/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '' && !/^\d+$/u.test(word) && !REF_WORD.test(word) && !STOP_WORDS.has(word));
  return new Set(words);
}

/** Somiglianza di Jaccard tra due insiemi di parole, con le parole in comune. */
function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): { similarity: number; shared: number } {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  const union = a.size + b.size - shared;
  return { similarity: union === 0 ? 0 : shared / union, shared };
}

/**
 * Il titolo più simile tra `others` (stesso agente: lo sceglie chi chiama), se la somiglianza di Jaccard delle parole
 * significative è almeno `TASK_PROPOSAL_SIMILARITY_THRESHOLD` e le parole in comune almeno
 * `TASK_PROPOSAL_SIMILARITY_MIN_SHARED`; a pari somiglianza il primo. Null se nessuno lo è.
 */
export function similarTaskTitle(title: string, others: readonly string[]): { index: number; title: string; similarity: number } | null {
  const words = significantTitleWords(title);
  if (words.size < TASK_PROPOSAL_SIMILARITY_MIN_SHARED) return null;
  let best: { index: number; title: string; similarity: number } | null = null;
  others.forEach((other, index) => {
    const { similarity, shared } = jaccard(words, significantTitleWords(other));
    if (shared < TASK_PROPOSAL_SIMILARITY_MIN_SHARED || similarity < TASK_PROPOSAL_SIMILARITY_THRESHOLD) return;
    if (best === null || similarity > best.similarity) best = { index, title: other, similarity };
  });
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Problemi di una proposta
// ---------------------------------------------------------------------------------------------------------------

export type TaskProposalIssue =
  | { code: 'OWNER_ONLY_ACTION'; phrases: string[] }
  | { code: 'REDACTED_TEXT'; placeholders: string[] }
  | {
      code: 'SIMILAR_TASK';
      /** Il simile è un compito non concluso dello stesso agente o una proposta precedente della stessa risposta. */
      source: 'open_task' | 'earlier_proposal';
      /** Posizione del titolo simile nell'elenco ricevuto (`sameAgentOpenTitles` o `earlierSameAgentTitles`). */
      index: number;
      title: string;
      similarity: number;
    };

export interface TaskProposalText {
  title: string;
  description: string;
  /** Perché la propone (facoltativo: le proposte salvate di un compito lo hanno a parte). */
  reason?: string | null;
}

/**
 * Problemi di una proposta, nell'ordine fisso di `TASK_PROPOSAL_ISSUE_CODES` (vuoto se non ne ha). Il compito simile si
 * cerca prima tra i compiti non conclusi dello stesso agente, poi tra le proposte precedenti della stessa risposta per lo
 * stesso agente (chi chiama sceglie gli elenchi: qui non si guarda l'agente).
 */
export function taskProposalIssues(
  proposal: TaskProposalText,
  context: { sameAgentOpenTitles: readonly string[]; earlierSameAgentTitles: readonly string[] },
): TaskProposalIssue[] {
  const texts = [proposal.title, proposal.description, proposal.reason ?? ''];
  const issues: TaskProposalIssue[] = [];
  const phrases = [...new Set(texts.flatMap(ownerOnlyActionClaims))];
  if (phrases.length > 0) issues.push({ code: 'OWNER_ONLY_ACTION', phrases });
  const placeholders = [...new Set(texts.flatMap(redactedPlaceholders))];
  if (placeholders.length > 0) issues.push({ code: 'REDACTED_TEXT', placeholders });
  const open = similarTaskTitle(proposal.title, context.sameAgentOpenTitles);
  const similar = open
    ? { source: 'open_task' as const, ...open }
    : (() => {
        const earlier = similarTaskTitle(proposal.title, context.earlierSameAgentTitles);
        return earlier ? { source: 'earlier_proposal' as const, ...earlier } : null;
      })();
  if (similar) issues.push({ code: 'SIMILAR_TASK', ...similar });
  return issues;
}
