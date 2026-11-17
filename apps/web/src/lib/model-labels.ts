// Modelli per agente visti dall'interfaccia: regioni, classi dei dati, strade, livelli di ragionamento, esiti per
// compito, forzature, chiamate e collegamenti in parole. Qui non si decide nulla: classe dei dati, regione ed esiti li
// calcola il codice (`@iconweave/core`, `model-rules.ts`) e li restituisce l'API; l'interfaccia sceglie come dirli.
// Logica pura, provata in model-labels.test.ts.
import {
  MODEL_OVERRIDE_TTL_DAYS,
  type ModelAgentAssignmentResponse,
  type ModelAssignmentsResponse,
  type ModelCallStatus,
  type ModelCandidateRejection,
  type ModelConnectionResponse,
  type ModelDataClass,
  type ModelDataRegion,
  type ModelDenyCodeValue,
  type ModelEffortValue,
  type ModelEntryBrief,
  type ModelOverrideBrief,
  type ModelOverrideRenewBlock,
  type ModelOverrideStatus,
  type ModelRetentionValue,
  type ModelRole,
  type ModelRouteValue,
  type ModelSummaryResponse,
  type ModelTaskCandidateState,
  type ModelViolationResponse,
  OVERRIDE_RENEW_WINDOW_DAYS,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDate, formatDateTime } from './format';

// ——— Parole fisse ———

/** Dove il modello tratterebbe i dati, calcolato dal codice dalla strada, dal modello e dalla regione AWS. */
export const REGION_TEXT: Readonly<Record<ModelDataRegion, string>> = {
  local: 'locale',
  eu: 'UE',
  us: 'Stati Uniti',
};

/** Regione in parole; null ⇒ la voce non è utilizzabile (l'API dice perché in `regionProblem`). */
export const regionText = (region: ModelDataRegion | null): string => (region === null ? 'regione non calcolabile' : REGION_TEXT[region]);

/** Frase «li tratterebbe …»: negli Stati Uniti, in UE, sui nostri server. */
export const REGION_PLACE: Readonly<Record<ModelDataRegion, string>> = {
  local: 'sui nostri server',
  eu: "nell'Unione europea",
  us: 'negli Stati Uniti',
};

export const regionPlace = (region: ModelDataRegion | null): string => (region === null ? 'in una regione che il sistema non sa calcolare' : REGION_PLACE[region]);

/** Classe dei dati di un compito, fissata dal codice. */
export const DATA_CLASS_TEXT: Readonly<Record<ModelDataClass, string>> = {
  public: 'pubblici',
  internal: 'interni, senza dati personali',
  confidential: 'riservati',
  personal: 'personali',
};

export const dataClassText = (value: ModelDataClass | null): string => (value === null ? 'classe non più registrata' : DATA_CLASS_TEXT[value]);

export const ROUTE_TEXT: Readonly<Record<ModelRouteValue, string>> = {
  anthropic_api: 'API diretta di Anthropic',
  anthropic_bedrock: 'Claude su AWS Bedrock',
};

/** Chiavi del `.env` letto solo dal worker, per strada: solo i nomi, mai i valori. */
export const ROUTE_KEYS: Readonly<Record<ModelRouteValue, string>> = {
  anthropic_api: 'ANTHROPIC_API_KEY',
  anthropic_bedrock: 'AWS_REGION con le credenziali AWS (chiavi di accesso, profilo o ruolo della macchina)',
};

export const EFFORT_TEXT: Readonly<Record<ModelEffortValue, string>> = {
  low: 'basso',
  medium: 'medio',
  high: 'alto',
  xhigh: 'molto alto',
  max: 'massimo',
};

export const RETENTION_TEXT: Readonly<Record<ModelRetentionValue, string>> = {
  standard: 'standard del fornitore',
  zero: 'zero (nessuna conservazione dichiarata)',
};

export const ROLE_TEXT: Readonly<Record<ModelRole, string>> = {
  primary: 'principale',
  fallback: 'di riserva',
};

/** Nomi degli agenti che possono avere un modello, quando l'API non dà il nome (filtri delle chiamate). */
export const AGENT_TEXT: Readonly<Record<string, string>> = {
  ceo: 'CEO',
  cfo: 'CFO',
  cmo: 'CMO',
  cto: 'CTO',
  rnd: 'Ricerca',
};

export const agentText = (key: string): string => AGENT_TEXT[key] ?? key;

/** Chi ha scritto catalogo, assegnazioni e forzature: solo il proprietario, dalla sua sessione (l'API lo impone). */
export const AUTHOR_TEXT = 'Il proprietario';

/** Perché una voce non vale per un compito. */
export const REJECTION_TEXT: Readonly<Record<ModelCandidateRejection, string>> = {
  MODEL_INACTIVE: 'la voce del catalogo è disattivata',
  MODEL_REGION_UNKNOWN: 'il sistema non sa calcolare dove la voce tratta i dati',
  MODEL_CAPABILITY_MISSING: 'la voce non ha le capacità che il compito chiede (risposte strutturate)',
  MODEL_DATA_CLASS_DENIED: 'la classe dei dati del compito non ammette la regione della voce',
};

/** Perché una chiamata adesso sarebbe negata. */
export const DENY_TEXT: Readonly<Record<ModelDenyCodeValue, string>> = {
  EMERGENCY_STOP: "l'arresto di emergenza è attivo",
  AGENT_INACTIVE: "l'agente è disattivato",
  TASK_UNKNOWN: 'il compito non è registrato nel codice',
  TASK_NOT_OF_AGENT: 'il compito non è di questo agente',
  MODEL_NOT_ASSIGNED: "l'agente non ha un modello",
  ...REJECTION_TEXT,
};

/** Codice di rifiuto in parole; un codice che l'interfaccia non conosce si dice per quello che è. */
export const denyText = (code: string | null): string =>
  code === null ? '—' : Object.hasOwn(DENY_TEXT, code) ? DENY_TEXT[code as ModelDenyCodeValue] : `codice senza descrizione nell'interfaccia (${code})`;

export const OVERRIDE_STATUS: Readonly<Record<ModelOverrideStatus, Label & { text: string }>> = {
  active: { label: 'Attiva', tone: 'orange', text: 'Vale adesso: le chiamate di quel compito con quella voce sono ammesse e segnate come forzate.' },
  expired: { label: 'Scaduta', tone: 'danger', text: `Passati i ${MODEL_OVERRIDE_TTL_DAYS} giorni: le chiamate tornano negate finché non la rinnovi o cambi modello.` },
  revoked: { label: 'Revocata', tone: 'neutral', text: 'Tolta dal proprietario: non vale più.' },
  superseded: { label: 'Sostituita', tone: 'neutral', text: "L'agente non usa più quella voce: la forzatura non vale." },
};

export const RENEW_BLOCK_TEXT: Readonly<Record<ModelOverrideRenewBlock, string>> = {
  REVOKED: 'È stata revocata: per forzare di nuovo riassegna il modello confermando la forzatura.',
  TOO_EARLY: `È ancora attiva: si rinnova solo negli ultimi ${OVERRIDE_RENEW_WINDOW_DAYS} giorni prima della scadenza.`,
  NOT_IN_ASSIGNMENT: "L'assegnazione corrente dell'agente non usa più questa voce.",
  NOT_NEEDED: 'La classe dei dati del compito ora ammette questa voce: non serve una forzatura.',
  NEWER_OVERRIDE: "C'è già una forzatura più recente e valida per lo stesso agente, compito e voce.",
};

export const CALL_STATUS: Readonly<Record<ModelCallStatus, Label & { text: string }>> = {
  started: { label: 'In corso', tone: 'medium', text: 'La chiamata è partita e non ha ancora un esito.' },
  completed: { label: 'Completata', tone: 'success', text: 'Il modello ha risposto e la risposta ha passato il controllo dello schema.' },
  refused: { label: 'Rifiutata dal modello', tone: 'orange', text: 'Il modello ha rifiutato di rispondere.' },
  failed: { label: 'Fallita', tone: 'danger', text: 'Errore del fornitore o risposta che non ha passato il controllo.' },
  denied: { label: 'Negata', tone: 'neutral', text: 'Negata prima di partire dai controlli deterministici: nessuna richiesta al fornitore.' },
};

export const CONNECTION_TEXT: Readonly<Record<'yes' | 'no' | 'unknown', Label>> = {
  yes: { label: 'Configurata', tone: 'success' },
  no: { label: 'Non configurata', tone: 'neutral' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

/** Frase sullo stato di una strada, dalla dichiarazione del worker (mai valori). */
export function connectionLine(row: ModelConnectionResponse['routes'][number]): string {
  if (row.configured === 'unknown') return 'Il worker non l’ha ancora dichiarata: si saprà al suo prossimo avvio.';
  const when = row.declaredAt ? ` (dichiarato dal worker il ${formatDateTime(row.declaredAt)})` : '';
  return row.configured === 'yes'
    ? `Il worker ha le chiavi di questa strada${when}.`
    : `Il worker non ha le chiavi di questa strada${when}: le chiamate su queste voci non partirebbero.`;
}

// ——— Voci e assegnazioni ———

/** Nome di una voce con la regione calcolata: «Opus 5.5 (API diretta) · Stati Uniti». */
export const entryName = (entry: Pick<ModelEntryBrief, 'label' | 'region'>): string => `${entry.label} · ${regionText(entry.region)}`;

/** Esito di una voce per un compito, in parole. */
export function candidateText(candidate: ModelTaskCandidateState): { label: string; tone: Label['tone']; text: string } {
  if (candidate.status === 'allowed') return { label: 'Ammesso', tone: 'success', text: 'La classe dei dati ammette questa voce.' };
  if (candidate.status === 'forced') {
    const until = candidate.override ? formatDateTime(candidate.override.expiresAt) : '—';
    return { label: `Forzato fino al ${until}`, tone: 'orange', text: 'La classe dei dati non lo ammetterebbe: vale solo per la tua forzatura.' };
  }
  const reason = candidate.denyCode === null ? 'motivo non indicato' : REJECTION_TEXT[candidate.denyCode];
  const expired = candidate.expiredOverride ? ` La forzatura è scaduta il ${formatDateTime(candidate.expiredOverride.expiresAt)}.` : '';
  return { label: 'Negato', tone: 'danger', text: `Negato perché ${reason}.${expired}` };
}

export interface ForcedRow {
  agentKey: string;
  agentName: string;
  taskLabel: string;
  role: ModelRole;
  entryId: string;
  override: ModelOverrideBrief;
}

/** Terne forzate adesso (voce ammessa solo dalla forzatura), dalla più vicina alla scadenza. */
export function forcedRows(items: readonly ModelAgentAssignmentResponse[]): ForcedRow[] {
  const rows: ForcedRow[] = [];
  for (const item of items) {
    for (const task of item.tasks) {
      for (const candidate of task.candidates) {
        if (candidate.status === 'forced' && candidate.override) {
          rows.push({ agentKey: item.agent.key, agentName: item.agent.name, taskLabel: task.label, role: candidate.role, entryId: candidate.entryId, override: candidate.override });
        }
      }
    }
  }
  return rows.sort((a, b) => Date.parse(a.override.expiresAt) - Date.parse(b.override.expiresAt));
}

/** Terne negate dopo la scadenza di una forzatura (le stesse contate da `blockedByExpiry`). */
export function blockedRows(items: readonly ModelAgentAssignmentResponse[]): ForcedRow[] {
  const rows: ForcedRow[] = [];
  for (const item of items) {
    for (const task of item.tasks) {
      for (const candidate of task.candidates) {
        if (candidate.status === 'denied' && candidate.expiredOverride) {
          rows.push({ agentKey: item.agent.key, agentName: item.agent.name, taskLabel: task.label, role: candidate.role, entryId: candidate.entryId, override: candidate.expiredOverride });
        }
      }
    }
  }
  return rows.sort((a, b) => Date.parse(a.override.expiresAt) - Date.parse(b.override.expiresAt));
}

/** Nome della voce dall'assegnazione corrente dell'agente (principale o riserva); l'identificativo se non c'è. */
export function entryOf(item: ModelAgentAssignmentResponse, entryId: string): ModelEntryBrief | null {
  const current = item.current;
  if (!current) return null;
  if (current.primary.id === entryId) return current.primary;
  if (current.fallback?.id === entryId) return current.fallback;
  return null;
}

/** Riga di una forzatura nella fascia: «CMO · Bozze di offerte ed email · voce principale». */
export const forcedRowText = (row: ForcedRow, entry: ModelEntryBrief | null): string =>
  `${row.agentName} · ${row.taskLabel} · ${entry ? entryName(entry) : 'voce'} (${ROLE_TEXT[row.role]})`;

/** Testo della fascia delle forzature attive: quante, prima scadenza. */
export function forcedBandText(assignments: Pick<ModelAssignmentsResponse, 'forcedActive' | 'items'>): string | null {
  if (assignments.forcedActive === 0) return null;
  const rows = forcedRows(assignments.items);
  const first = rows[0];
  const count = countLabel(assignments.forcedActive, 'forzatura attiva', 'forzature attive');
  return first ? `${count}: la prima scade il ${formatDateTime(first.override.expiresAt)}.` : `${count}.`;
}

/** Testo della fascia delle forzature scadute che oggi bloccano. */
export function blockedBandText(blocked: number): string | null {
  if (blocked === 0) return null;
  return `${countLabel(blocked, 'forzatura scaduta oggi blocca', 'forzature scadute oggi bloccano')} le chiamate: rinnovala con un motivo nuovo o assegna un modello che la classe dei dati ammette.`;
}

/** L'agente ha almeno un compito forzato adesso? */
export const agentHasForced = (item: ModelAgentAssignmentResponse): boolean =>
  item.tasks.some((task) => task.candidates.some((candidate) => candidate.status === 'forced'));

// ——— Violazioni e forzatura ———

/** Una violazione in parole: compito, quali dati, modello, dove li tratterebbe. */
export function violationText(violation: ModelViolationResponse): string {
  return `${violation.taskLabel}: dati ${DATA_CLASS_TEXT[violation.dataClass]}. Il modello ${violation.entryLabel} (voce ${ROLE_TEXT[violation.role]}) li tratterebbe ${regionPlace(violation.region)}, e la classe dei dati non lo ammette.`;
}

/** Seconda conferma della forzatura: ripete tutto e dice durata, audit e limiti. */
export function forceConfirmMessage(agentName: string, violations: readonly ModelViolationResponse[]): string {
  const lines = violations.map(
    (violation) =>
      `${violation.taskLabel} (dati ${DATA_CLASS_TEXT[violation.dataClass]}) con ${violation.entryLabel}, voce ${ROLE_TEXT[violation.role]}, regione ${regionText(violation.region)}`,
  );
  return [
    `Stai forzando per ${agentName}: ${lines.join('; ')}.`,
    `La forzatura dura ${MODEL_OVERRIDE_TTL_DAYS} giorni, resta nell'audit con il tuo motivo e si può revocare in ogni momento.`,
    'Non rende lecito il trattamento: servono comunque il DPA del fornitore e la valutazione d’impatto.',
  ].join(' ');
}

// ——— Riepilogo per Home e Impostazioni ———

/** Riga di «Da guardare» in Home: solo se una forzatura scaduta blocca o una attiva sta per scadere. */
export function modelWatch(summary: ModelSummaryResponse): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  if (summary.blockedByExpiry > 0) {
    return {
      title: 'Modelli: forzature scadute',
      detail: `${countLabel(summary.blockedByExpiry, 'forzatura scaduta blocca', 'forzature scadute bloccano')} le chiamate di un compito`,
      tone: 'danger',
      meta: summary.expiringSoon > 0 ? `Altre ${summary.expiringSoon} in scadenza entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni` : 'Rinnova o cambia modello',
    };
  }
  if (summary.expiringSoon > 0) {
    return {
      title: 'Modelli: forzature in scadenza',
      detail: `${countLabel(summary.expiringSoon, 'forzatura scade', 'forzature scadono')} entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni`,
      tone: 'warning',
      meta: 'Si rinnova con un motivo nuovo',
    };
  }
  return null;
}

/** Riga del riepilogo di Impostazioni. */
export function modelSummaryText(summary: ModelSummaryResponse): string {
  const parts = [
    summary.forcedActive === 0 ? 'nessuna forzatura attiva' : countLabel(summary.forcedActive, 'forzatura attiva', 'forzature attive'),
    summary.blockedByExpiry > 0 ? countLabel(summary.blockedByExpiry, 'scaduta che blocca', 'scadute che bloccano') : null,
    summary.expiringSoon > 0 ? `${summary.expiringSoon} in scadenza entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni` : null,
    summary.agentsWithoutModel > 0 ? countLabel(summary.agentsWithoutModel, 'agente senza modello', 'agenti senza modello') : null,
  ].filter((part): part is string => part !== null);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ——— Catalogo ———

/** Prezzo per milione di token come stringa dell'API, con la virgola e la valuta: «3,00 USD». Nessun calcolo. */
export const priceText = (value: string, currency: string): string => `${value.replace('.', ',')} ${currency}`;

/** Prezzi di una voce con la data: «3,00 USD in ingresso, 15,00 USD in uscita per milione di token, prezzi al 17 nov 2026». */
export const pricesText = (entry: { inputPricePerMTok: string; outputPricePerMTok: string; priceCurrency: string; pricesAsOf: string }): string =>
  `${priceText(entry.inputPricePerMTok, entry.priceCurrency)} in ingresso, ${priceText(entry.outputPricePerMTok, entry.priceCurrency)} in uscita per milione di token, prezzi al ${formatDate(entry.pricesAsOf)}`;

/** Capacità in parole. */
export const capabilitiesText = (capabilities: { structuredOutput: boolean; maxContextTokens: number }): string =>
  `${capabilities.structuredOutput ? 'risposte strutturate' : 'senza risposte strutturate'}, contesto fino a ${new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(capabilities.maxContextTokens)} token`;

/** Chi usa la voce, in parole. */
export function usedByText(usedBy: readonly { agentKey: string; role: ModelRole }[]): string {
  if (usedBy.length === 0) return 'Nessun agente';
  return usedBy.map((use) => `${agentText(use.agentKey)} (${ROLE_TEXT[use.role]})`).join(', ');
}

/** Testo della conferma di disattivazione: dice se la voce è in uso. */
export function deactivateMessage(label: string, usedBy: readonly { agentKey: string; role: ModelRole }[]): string {
  if (usedBy.length === 0) return `${label} non è usata da nessun agente: non comparirà più tra le voci da scegliere. Si può riattivare.`;
  return `${label} è usata da ${usedByText(usedBy)}: da adesso le loro chiamate su questa voce sarebbero negate (voce disattivata). Si può riattivare.`;
}
