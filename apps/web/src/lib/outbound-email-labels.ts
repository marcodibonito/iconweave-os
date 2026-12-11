// Email in uscita viste dall'interfaccia: origine, stato in parole, controparte, esiti dei solleciti, permessi d'invio e
// collegamento. Qui non si decide e non si ricalcola nulla: lo stato di ogni email (`state`, con etichetta e motivo)
// arriva dall'API, che lo ricava con `outboundEmailState` dal consenso e dalla riga del registro; totali, giorni di
// ritardo e testo dei solleciti li calcola l'API. L'interfaccia sceglie solo il tono e una spiegazione più lunga.
// Provato in outbound-email-labels.test.ts.
import {
  type OutboundEmailResponse,
  type OutboundProposalRef,
  OUTBOUND_EMAIL_ORIGINS,
  OUTBOUND_EMAIL_STATE_FILTERS,
  type MailSendConnectionResponse,
  type OutboundCounterparty,
  type OutboundCounterpartyKind,
  type OutboundEmailOrigin,
  type OutboundEmailStateCode,
  type OutboundEmailStateFilter,
  type OutboundRecipientsResponse,
  type PaymentReminderOutcome,
  type PaymentReminderRecipient,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import type { FilterSpec, SearchParams } from './list-params';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID.test(value);

// ——— Origine ———

export const OUTBOUND_ORIGIN: Record<OutboundEmailOrigin, { label: string; text: string; agent: string }> = {
  manual: {
    label: 'Scritta da te',
    text: 'Email scritta dal proprietario dalla scheda di un record; parte a nome dell’agente commerciale (cmo).',
    agent: 'cmo',
  },
  payment_reminder: {
    label: 'Sollecito di pagamento',
    text: 'Sollecito composto dal modello confermato con le rate scadute; parte a nome dell’agente amministrativo (cfo).',
    agent: 'cfo',
  },
  proposal: {
    label: 'Offerta',
    text: 'Email di una versione dell’offerta, composta dal sistema con oggetto, testo, voci, totale e validità; parte a nome dell’agente commerciale (cmo) solo dopo il tuo consenso.',
    agent: 'cmo',
  },
  agent_task: {
    label: 'Compito di un agente',
    text: 'Email proposta dall’agente durante un compito in cui gli hai dato il permesso: oggetto e testo li ha scritti un modello, il destinatario è del collegamento del compito; parte a nome dell’agente del compito solo dopo il tuo consenso.',
    agent: 'agente del compito',
  },
};

// ——— Stato (dall'API) ———

/**
 * Tono e spiegazione per ogni stato calcolato dall'API. L'etichetta breve è quella dell'API (`state.label`); qui c'è
 * solo come cosa dirne di più.
 */
export const OUTBOUND_STATE: Record<OutboundEmailStateCode, { tone: PillTone; notice: 'info' | 'error' | 'success'; text: string }> = {
  awaiting_approval: {
    tone: 'warning',
    notice: 'info',
    text: 'Aspetta la tua decisione nella richiesta di consenso. Finché non approvi non parte nulla.',
  },
  rejected: { tone: 'neutral', notice: 'info', text: 'Hai rifiutato la richiesta: la email non parte e non si riusa. Per riprovare serve una nuova email.' },
  approval_expired: {
    tone: 'neutral',
    notice: 'info',
    text: 'Il consenso non è stato usato entro 48 ore dall’approvazione: la email non parte. Per riprovare serve una nuova email.',
  },
  approval_revoked: { tone: 'neutral', notice: 'info', text: 'Hai revocato il consenso prima dell’invio: la email non parte e non si riusa.' },
  approved_queued: {
    tone: 'accent',
    notice: 'info',
    text: 'Non ancora inviata: la invia il worker, una volta sola, dopo una nuova valutazione del Governor e il controllo che il destinatario sia ancora quello in anagrafica. Se il worker non è avviato, resta in coda.',
  },
  approved_not_sent: {
    tone: 'orange',
    notice: 'error',
    text: 'Il consenso non è stato usato. Il motivo è qui sotto; tolta la causa, dalla richiesta di consenso puoi riprovare l’esecuzione finché il consenso vale. Se il destinatario è cambiato serve una nuova email.',
  },
  sending: { tone: 'medium', notice: 'info', text: 'Consenso usato: l’invio è in corso o non ha ancora risposto.' },
  sent: { tone: 'success', notice: 'success', text: 'Gmail l’ha accettata, oppure la verifica l’ha trovata tra i messaggi inviati.' },
  sent_manual: {
    tone: 'success',
    notice: 'info',
    text: 'L’esito era incerto e l’hai chiuso tu a mano come inviata, con la prova nel registro: non è una conferma di Gmail.',
  },
  uncertain: {
    tone: 'danger',
    notice: 'error',
    text: 'Non si sa se Gmail l’ha inviata. Non viene rimandata: si chiarisce dal registro delle azioni, con la verifica tra i messaggi inviati o, se questa non conclude, con la tua chiusura a mano con prova.',
  },
  failed: {
    tone: 'neutral',
    notice: 'error',
    text: 'Non inviata per un errore certo (per esempio un limite di Gmail): non si riprova da sola. Per riprovare serve una nuova email.',
  },
  not_sent_manual: {
    tone: 'neutral',
    notice: 'info',
    text: 'L’esito era incerto e l’hai chiuso tu a mano come non inviata, con la prova nel registro. Per riprovare serve una nuova email.',
  },
  cancelled: {
    tone: 'orange',
    notice: 'error',
    text: 'La prenotazione è stata annullata prima dell’invio (per esempio per l’arresto di emergenza o un controllo non più soddisfatto): la email NON è partita e il consenso non si riusa.',
  },
};

/** Gruppi di stato del filtro dell'elenco (lo stato preciso è nella riga). */
export const OUTBOUND_STATE_FILTER: Record<OutboundEmailStateFilter, string> = {
  awaiting_approval: 'In attesa del consenso',
  approved: 'Approvate, non ancora usate',
  sent: 'Inviate',
  uncertain: 'Esito incerto',
  not_sent: 'Non partite',
};

/** Lo stato chiede di guardare il registro delle azioni (esito da chiarire). */
export const needsReconciliation = (code: OutboundEmailStateCode): boolean => code === 'uncertain';

/** La pagina può aggiornarsi da sola: lo stato cambierà senza una tua decisione (in coda o in invio). */
export const changesByItself = (code: OutboundEmailStateCode): boolean => code === 'approved_queued' || code === 'sending';

// ——— Filtri dell'elenco ———

/** Filtri a scelta di `/posta/inviate`: origine e gruppo di stato (valori dell'API nell'indirizzo). */
export const OUTBOUND_FILTERS: readonly FilterSpec[] = [
  { param: 'origine', apiParam: 'origin', values: OUTBOUND_EMAIL_ORIGINS },
  { param: 'stato', apiParam: 'state', values: OUTBOUND_EMAIL_STATE_FILTERS },
];

/** Filtri per controparte: identificativo nell'indirizzo, accettato solo se ha la forma giusta. */
const COUNTERPARTY_PARAMS = [
  { param: 'cliente', apiParam: 'clientId' },
  { param: 'referente', apiParam: 'contactId' },
  { param: 'lead', apiParam: 'leadId' },
  { param: 'fornitore', apiParam: 'supplierId' },
  // non è una controparte ma si filtra allo stesso modo: le email delle versioni dell'offerta di una trattativa
  { param: 'trattativa', apiParam: 'opportunityId' },
] as const;

/**
 * Filtri dell'elenco per la pagina indicata: quelli a scelta più quelli per controparte, questi con il solo valore
 * presente nell'indirizzo (se è un identificativo valido). Così la regola comune degli elenchi li legge e li porta.
 */
export function outboundFilters(searchParams: SearchParams): FilterSpec[] {
  const ids = COUNTERPARTY_PARAMS.flatMap(({ param, apiParam }) => {
    const raw = searchParams[param];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return value !== undefined && isUuid(value) ? [{ param, apiParam, values: [value] }] : [];
  });
  return [...OUTBOUND_FILTERS, ...ids];
}

export const COUNTERPARTY_FILTER_PARAMS: readonly string[] = COUNTERPARTY_PARAMS.map((item) => item.param);

// ——— Controparte ———

export const COUNTERPARTY_KIND: Record<OutboundCounterpartyKind, string> = {
  client: 'Cliente',
  client_contact: 'Referente del cliente',
  lead: 'Lead',
  supplier: 'Fornitore',
};

/** Scheda della controparte nell'anagrafica (un referente si apre nella scheda del suo cliente). */
export function counterpartyHref(counterparty: Pick<OutboundCounterparty, 'kind' | 'id' | 'clientId'>): string | null {
  const id = counterparty.kind === 'client_contact' ? counterparty.clientId : counterparty.id;
  if (id === null || !isUuid(id)) return null;
  switch (counterparty.kind) {
    case 'client':
    case 'client_contact':
      return `/clienti/${encodeURIComponent(id)}`;
    case 'lead':
      return `/crm/lead/${encodeURIComponent(id)}`;
    case 'supplier':
      return `/fornitori/${encodeURIComponent(id)}`;
  }
}

/** Dove si aggiunge l'indirizzo di un record che non ce l'ha. */
export function addAddressHref(item: OutboundRecipientsResponse['withoutAddress'][number], clientId: string | null): string | null {
  const id = item.counterpartyId;
  if (!isUuid(id)) return null;
  switch (item.counterpartyKind) {
    case 'client':
      return `/clienti/${encodeURIComponent(id)}/modifica`;
    case 'client_contact':
      // i referenti si modificano dalla scheda del cliente
      return clientId !== null && isUuid(clientId) ? `/clienti/${encodeURIComponent(clientId)}` : null;
    case 'lead':
      return `/crm/lead/${encodeURIComponent(id)}/modifica`;
    case 'supplier':
      return `/fornitori/${encodeURIComponent(id)}/modifica`;
  }
}

// ——— Scrivere una email: da quale record ———

export type ComposeTarget = { kind: 'cliente' | 'lead' | 'fornitore'; id: string };

/** Il record da cui si scrive, dall'indirizzo (`?cliente=`, `?lead=` o `?fornitore=`): esattamente uno, valido. */
export function readComposeTarget(searchParams: SearchParams): ComposeTarget | null {
  const found: ComposeTarget[] = [];
  for (const kind of ['cliente', 'lead', 'fornitore'] as const) {
    const raw = searchParams[kind];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value !== undefined && value !== '') {
      if (!isUuid(value)) return null;
      found.push({ kind, id: value });
    }
  }
  return found.length === 1 ? (found[0] as ComposeTarget) : null;
}

export const COMPOSE_API_PARAM: Record<ComposeTarget['kind'], 'clientId' | 'leadId' | 'supplierId'> = {
  cliente: 'clientId',
  lead: 'leadId',
  fornitore: 'supplierId',
};

/** Scheda del record da cui si scrive. */
export function composeBackHref(target: ComposeTarget): string {
  const id = encodeURIComponent(target.id);
  return target.kind === 'cliente' ? `/clienti/${id}` : target.kind === 'lead' ? `/crm/lead/${id}` : `/fornitori/${id}`;
}

/** Dove si scrive a un record. */
export const composeHref = (kind: ComposeTarget['kind'], id: string): string => `/posta/scrivi?${kind}=${encodeURIComponent(id)}`;

/** Valore di una scelta del destinatario: tipo, record e indirizzo (l'indirizzo per ultimo: non contiene «|»). */
export const recipientValue = (option: { counterpartyKind: string; counterpartyId: string; address: string }): string =>
  `${option.counterpartyKind}|${option.counterpartyId}|${option.address}`;

/** Al contrario: la scelta letta dal modulo; un valore malformato ⇒ null (lo schema lo respinge). */
export function parseRecipientValue(value: string): { counterpartyKind: string; counterpartyId: string; to: string } | null {
  const first = value.indexOf('|');
  const second = first < 0 ? -1 : value.indexOf('|', first + 1);
  if (first <= 0 || second <= first + 1 || second === value.length - 1) return null;
  return { counterpartyKind: value.slice(0, first), counterpartyId: value.slice(first + 1, second), to: value.slice(second + 1) };
}

// ——— Rifiuto del Governor al momento di scrivere ———

export type DeniedKind = 'capability' | 'emergency-stop' | 'other';

/** Che cosa dire accanto a un rifiuto del Governor (`OUTBOUND_EMAIL_DENIED`), dalla regola. */
export function deniedKind(ruleCode: string | undefined): DeniedKind {
  if (ruleCode === 'EMERGENCY_STOP') return 'emergency-stop';
  if (ruleCode !== undefined && ruleCode.startsWith('CAPABILITY_')) return 'capability';
  return 'other';
}

// ——— Solleciti ———

export const RECIPIENT_SOURCE: Record<PaymentReminderRecipient['source'], string> = {
  client: 'email del cliente',
  primary_contact: 'email del referente principale',
};

export const REMINDER_OUTCOME: Record<PaymentReminderOutcome, { label: string; tone: 'success' | 'error' | 'info' }> = {
  created: { label: 'Preparato, in attesa del tuo consenso', tone: 'success' },
  pending_exists: { label: 'Non preparato: c’è già un sollecito in attesa', tone: 'info' },
  nothing_overdue: { label: 'Non preparato: nessuna rata scaduta', tone: 'info' },
  no_address: { label: 'Non preparato: nessun indirizzo', tone: 'error' },
  denied: { label: 'Non preparato: negato dal Governor', tone: 'error' },
  content_invalid: { label: 'Non preparato: testo non valido', tone: 'error' },
  not_found: { label: 'Non preparato: cliente non trovato', tone: 'error' },
};

/** Esito di un intero lotto rifiutato dall'API (409), detto dopo il ricaricamento con `?esito=`. */
export const REMINDER_PAGE_OUTCOMES = {
  'modello-non-confermato': {
    tone: 'error',
    text: 'Nessun sollecito preparato: il modello del sollecito non è confermato. Confermalo nella pagina del modello, poi scegli di nuovo i clienti.',
  },
  'sollecito-in-attesa': {
    tone: 'error',
    text: 'Nessun sollecito preparato: almeno uno dei clienti scelti ha già un sollecito in attesa del tuo consenso. Decidi quello (o toglilo dalla scelta), poi riprova. L’elenco qui sotto è aggiornato.',
  },
} as const satisfies Record<string, { tone: 'error' | 'success'; text: string }>;

export type ReminderPageOutcome = keyof typeof REMINDER_PAGE_OUTCOMES;

export function readReminderPageOutcome(value: string | string[] | undefined): ReminderPageOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(REMINDER_PAGE_OUTCOMES, text) ? (text as ReminderPageOutcome) : null;
}

/** Esiti della pagina del modello, nell'indirizzo dopo un salvataggio o una conferma. */
export const TEMPLATE_OUTCOMES = {
  salvato: {
    tone: 'success',
    text: 'Nuova versione salvata. Non è ancora in uso finché non la confermi: fino ad allora vale l’ultima versione confermata, se c’è.',
  },
  confermato: { tone: 'success', text: 'Modello confermato: da adesso i solleciti nuovi usano questa versione. Quelli già preparati restano con il loro testo.' },
  conflitto: {
    tone: 'error',
    text: 'Il modello è cambiato dopo che l’avevi aperto (un’altra modifica o conferma è arrivata prima): la tua modifica non è stata registrata. Qui sotto la versione attuale; rileggila e, se serve, ripeti.',
  },
} as const satisfies Record<string, { tone: 'error' | 'success'; text: string }>;

export type TemplateOutcome = keyof typeof TEMPLATE_OUTCOMES;

export function readTemplateOutcome(value: string | string[] | undefined): TemplateOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(TEMPLATE_OUTCOMES, text) ? (text as TemplateOutcome) : null;
}

// ——— Collegamento d'invio ———

export const SEND_CONFIGURED: Record<MailSendConnectionResponse['configured'], { label: string; tone: PillTone; text: string }> = {
  yes: {
    label: 'Permesso di invio configurato',
    tone: 'success',
    text: 'Il worker ha il collegamento di invio: l’ultima email approvata che l’ha raggiunto è stata prenotata nel registro.',
  },
  no: {
    label: 'Permesso di invio non configurato',
    tone: 'danger',
    text: 'L’ultima email approvata che ha raggiunto il worker non è partita perché il worker non ha il collegamento di invio (fornitore non registrato).',
  },
  unknown: {
    label: 'Permesso di invio non ancora noto',
    tone: 'neutral',
    text: 'Nessuna email approvata ha ancora raggiunto il worker: solo allora si sa se il collegamento di invio c’è. L’API non conosce le credenziali e non le legge.',
  },
};

/** Il permesso d'invio dell'agente è concesso? Il motivo del no dall'API, la regola in codice. */
export const permissionMissing = (permission: { allowed: boolean }): boolean => !permission.allowed;

/** Identificativo dell'email in uscita da un'azione logica `mail:send:<id>` (come `outboundLogicalActionId`). */
export function outboundEmailIdOf(logicalActionId: string): string | null {
  const prefix = 'mail:send:';
  if (!logicalActionId.startsWith(prefix)) return null;
  const id = logicalActionId.slice(prefix.length);
  return isUuid(id) ? id : null;
}

// ——— Email di una versione dell'offerta ———

/** Scheda della trattativa, all'altezza della versione dell'offerta. */
export const proposalHref = (proposal: Pick<OutboundProposalRef, 'opportunityId' | 'proposalId'>): string =>
  `/crm/trattative/${encodeURIComponent(proposal.opportunityId)}#offerta-${encodeURIComponent(proposal.proposalId)}`;

/** Pagina «Prepara l'invio» di una versione. */
export const proposalSendHref = (opportunityId: string, proposalId: string): string =>
  `/crm/trattative/${encodeURIComponent(opportunityId)}/offerta/${encodeURIComponent(proposalId)}/invio`;

/** Elenco delle email in uscita di una trattativa. */
export const opportunityEmailsHref = (opportunityId: string): string => `/posta/inviate?trattativa=${encodeURIComponent(opportunityId)}`;

/**
 * Email più recente di ogni versione (l'elenco dell'API arriva dalla più recente): è quella che dice a che punto è
 * l'invio. Le precedenti restano nell'elenco della posta.
 */
export function latestEmailByProposal(emails: readonly OutboundEmailResponse[]): Map<string, OutboundEmailResponse> {
  const latest = new Map<string, OutboundEmailResponse>();
  for (const email of emails) {
    const id = email.proposal?.proposalId;
    if (!id) continue;
    const seen = latest.get(id);
    if (!seen || email.createdAt > seen.createdAt) latest.set(id, email);
  }
  return latest;
}

/** Testi della pagina «Prepara l'invio» e dei blocchi che l'API restituisce in parole (il messaggio è dell'API). */
export const PROPOSAL_SEND_NOTE =
  'L’email non parte adesso: diventa una richiesta di consenso con questo oggetto e questo testo esatti, e la versione passa «In approvazione». Parte solo dopo che l’hai approvata, una volta sola.';

/** Si può preparare l'invio di una versione? Solo una bozza, su una trattativa aperta, con oggetto, testo e voci. */
export function proposalSendReadiness(
  proposal: { status: string; subject: string | null; body: string | null; items: readonly unknown[] },
  opportunityOpen: boolean,
): { ok: true } | { ok: false; reason: string } | null {
  if (!opportunityOpen || proposal.status !== 'draft') return null;
  if (!proposal.subject?.trim() || !proposal.body?.trim() || proposal.items.length === 0) {
    return {
      ok: false,
      reason: 'Per prepararne l’invio servono oggetto, testo e almeno una voce: creali con una nuova versione dell’offerta.',
    };
  }
  return { ok: true };
}

/**
 * A che punto è l'invio di una versione, in parole, dallo stato della versione e dall'ultima sua email (stato
 * calcolato dall'API). `null` se la versione non è mai passata dalla casella collegata.
 */
export function proposalSendSituation(
  proposalStatus: string,
  email: Pick<OutboundEmailResponse, 'state'> | undefined,
): { tone: 'info' | 'error' | 'success'; text: string } | null {
  if (!email) {
    return proposalStatus === 'pending_approval'
      ? { tone: 'info', text: 'In attesa del consenso sulla sua email: la trovi in Approvazioni.' }
      : null;
  }
  const label = email.state.label;
  if (proposalStatus === 'pending_approval') {
    return email.state.code === 'uncertain'
      ? { tone: 'error', text: `Email: ${label}. La versione resta «In approvazione» finché l’esito non si chiarisce dal registro delle azioni; non viene rimandata.` }
      : { tone: 'info', text: `Email: ${label}. La versione diventa «Inviata» solo quando l’invio riesce.` };
  }
  if (proposalStatus === 'draft') {
    return {
      tone: 'info',
      text: `L’ultima email di questa versione non è partita (${label.toLowerCase()}): la versione è tornata in bozza. Puoi prepararne una nuova.`,
    };
  }
  if (proposalStatus === 'sent' && (email.state.code === 'sent' || email.state.code === 'sent_manual')) {
    return { tone: 'success', text: `Inviata dalla casella collegata (${label.toLowerCase()}).` };
  }
  return null;
}

// ——— PDF dell'offerta allegato (puntata 40) ———
/** Codici dei blocchi dell'anteprima che riguardano il PDF (il messaggio in parole lo dà l'API, con U+XXXX). */
export const PDF_BLOCKER_CODES: readonly string[] = ['PDF_UNSUPPORTED_CHARACTER', 'PDF_TOO_LARGE'];

export const isPdfBlocker = (blocker: { code: string }): boolean => PDF_BLOCKER_CODES.includes(blocker.code);

/** Spiegazione breve di un blocco del PDF, accanto al messaggio dell'API. */
export const PDF_BLOCKER_TEXT: Record<string, string> = {
  PDF_UNSUPPORTED_CHARACTER:
    'Il PDF usa un carattere standard che non sa scrivere questo segno: il sistema non lo sostituisce da solo. Togli o cambia il carattere con una nuova versione.',
  PDF_TOO_LARGE: 'Il PDF supererebbe i 2 MB ammessi per l’allegato: accorcia il testo o le voci con una nuova versione.',
};

const BYTES_FORMAT = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
const KB_FORMAT = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Dimensione in parole: «812 byte», «48,2 KB (49.357 byte)», «1,5 MB (1.572.864 byte)». Mai arrotondata a zero. */
export function fileSizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'dimensione non nota';
  const exact = `${BYTES_FORMAT.format(bytes)} byte`;
  if (bytes < 1024) return exact;
  if (bytes < 1024 * 1024) return `${KB_FORMAT.format(bytes / 1024)} KB (${exact})`;
  return `${KB_FORMAT.format(bytes / (1024 * 1024))} MB (${exact})`;
}

/** PDF allegato a un'email in uscita, scaricato tramite la route dell'interfaccia (nessuna logica, solo inoltro). */
export const attachmentDownloadHref = (emailId: string): string => `/posta/inviate/${encodeURIComponent(emailId)}/allegato`;

/** Anteprima del PDF di una versione (non salva nulla), tramite la route dell'interfaccia. */
export const proposalPdfPreviewHref = (opportunityId: string, proposalId: string): string =>
  `${proposalSendHref(opportunityId, proposalId)}/anteprima-pdf`;

/** Nota fissa sull'allegato: generato dal codice, coperto dal consenso, mai rigenerato all'invio. */
export const ATTACHMENT_NOTE =
  'Il PDF lo genera il sistema dal contenuto della versione, senza un modello. Il consenso copre anche questo file (nome, dimensione e impronta): all’invio parte il file salvato, ricontrollato, mai uno rigenerato.';
