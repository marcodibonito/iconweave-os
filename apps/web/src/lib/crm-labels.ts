// Nomi in italiano di stati, tipi e fasi, colori delle etichette e azioni mostrate per ogni stato.
// Le transizioni ammesse vengono dai contratti (PROPOSAL_TRANSITIONS, stati aperti): qui non si decide nulla,
// si sceglie solo che cosa mostrare. Provato in crm-labels.test.ts.
import {
  type ClientKind,
  type ClientStatus,
  type LeadSource,
  type LeadStatus,
  OPEN_LEAD_STATUSES,
  OPEN_OPPORTUNITY_STAGES,
  type OpportunityStage,
  PROPOSAL_TRANSITIONS,
  type ProposalStatus,
  RESERVED_PROPOSAL_STATUSES,
  type SupplierKind,
  type SupplierStatus,
} from '@iconweave/contracts';

/** Colori delle etichette a pillola (vedi `Pill` in components/ui.tsx). */
export type LabelTone = 'high' | 'medium' | 'low' | 'success' | 'warning' | 'neutral' | 'accent' | 'orange' | 'danger';

export interface Label {
  label: string;
  tone: LabelTone;
}

export const CLIENT_KIND: Record<ClientKind, string> = { company: 'Azienda', person: 'Persona fisica' };

export const CLIENT_STATUS: Record<ClientStatus, Label> = {
  prospect: { label: 'Potenziale', tone: 'medium' },
  active: { label: 'Attivo', tone: 'success' },
  inactive: { label: 'Disattivato', tone: 'neutral' },
};

/** Nomi al plurale per i filtri dell'elenco dei clienti. */
export const CLIENT_STATUS_FILTER: Record<ClientStatus, string> = {
  prospect: 'Potenziali',
  active: 'Attivi',
  inactive: 'Disattivati',
};

export const SUPPLIER_KIND: Record<SupplierKind, Label> = {
  supplier: { label: 'Fornitore', tone: 'neutral' },
  sales_agent: { label: 'Agente di vendita', tone: 'accent' },
};

export const SUPPLIER_STATUS: Record<SupplierStatus, Label> = {
  active: { label: 'Attivo', tone: 'success' },
  inactive: { label: 'Disattivato', tone: 'neutral' },
};

export const LEAD_SOURCE: Record<LeadSource, string> = {
  site_form: 'Modulo del sito',
  email: 'Email',
  referral: 'Segnalazione',
  manual: 'Inserito a mano',
};

export const LEAD_STATUS: Record<LeadStatus, Label> = {
  new: { label: 'Nuovo', tone: 'high' },
  qualifying: { label: 'In qualifica', tone: 'medium' },
  qualified: { label: 'Qualificato', tone: 'success' },
  discarded: { label: 'Scartato', tone: 'neutral' },
  converted: { label: 'Convertito', tone: 'accent' },
};

export const OPPORTUNITY_STAGE: Record<OpportunityStage, Label> = {
  open: { label: 'Aperta', tone: 'medium' },
  proposal: { label: 'In offerta', tone: 'high' },
  won: { label: 'Vinta', tone: 'success' },
  lost: { label: 'Persa', tone: 'neutral' },
};

export const PROPOSAL_STATUS: Record<ProposalStatus, Label> = {
  draft: { label: 'Bozza', tone: 'accent' },
  pending_approval: { label: 'In approvazione', tone: 'warning' },
  approved: { label: 'Approvata', tone: 'medium' },
  sent: { label: 'Inviata', tone: 'medium' },
  accepted: { label: 'Accettata', tone: 'success' },
  rejected: { label: 'Rifiutata', tone: 'low' },
  expired: { label: 'Scaduta', tone: 'neutral' },
};

// ——— Lead ———

export const isLeadOpen = (status: LeadStatus): boolean => (OPEN_LEAD_STATUSES as readonly LeadStatus[]).includes(status);

/** Azione di qualifica: stato di arrivo e testo del pulsante. */
export interface LeadMove {
  status: (typeof OPEN_LEAD_STATUSES)[number];
  label: string;
}

const LEAD_MOVE_LABEL: Record<(typeof OPEN_LEAD_STATUSES)[number], string> = {
  new: 'Riporta a nuovo',
  qualifying: 'Inizia la qualifica',
  qualified: 'Segna come qualificato',
};

/** Cambi di stato offerti per un lead: solo tra gli stati aperti, mai verso lo stato attuale. */
export function leadMoves(status: LeadStatus): LeadMove[] {
  if (!isLeadOpen(status)) return [];
  return OPEN_LEAD_STATUSES.filter((target) => target !== status).map((target) => ({
    status: target,
    label: LEAD_MOVE_LABEL[target],
  }));
}

/** Nome da mostrare per un lead: azienda, poi contatto, poi email o telefono. */
export function leadTitle(lead: { companyName: string | null; contactName: string | null; email: string | null; phone: string | null }): string {
  return lead.companyName ?? lead.contactName ?? lead.email ?? lead.phone ?? 'Lead senza nome';
}

// ——— Trattative e offerte ———

export const isOpportunityOpen = (stage: OpportunityStage): boolean => OPEN_OPPORTUNITY_STAGES.includes(stage);

/** Cambio di stato di un'offerta come lo mostra l'interfaccia: pulsante e conferma. */
export interface ProposalMove {
  status: ProposalStatus;
  label: string;
  /** Testo della finestra di conferma: tutti i cambi di stato dell'offerta sono definitivi. */
  confirm: string;
}

const PROPOSAL_MOVE: Partial<Record<ProposalStatus, { label: string; confirm: string }>> = {
  sent: {
    label: 'Segna come inviata',
    confirm:
      "Registra che hai già inviato tu l'offerta, fuori da Iconweave OS: da qui non parte nulla. Per farla partire dalla casella collegata, con il tuo consenso, usa invece «Prepara l'invio». Non si torna alla bozza.",
  },
  accepted: { label: 'Segna come accettata', confirm: "L'offerta diventa accettata: è uno stato finale." },
  rejected: { label: 'Segna come rifiutata', confirm: "L'offerta diventa rifiutata: è uno stato finale." },
  expired: { label: 'Segna come scaduta', confirm: "L'offerta diventa scaduta: è uno stato finale." },
};

const isReserved = (status: ProposalStatus) => (RESERVED_PROPOSAL_STATUSES as readonly ProposalStatus[]).includes(status);

/**
 * Cambi di stato offerti per un'offerta: quelli di `PROPOSAL_TRANSITIONS`, senza gli stati riservati al motore
 * delle approvazioni. Nessuno se la trattativa è chiusa (l'API li rifiuterebbe).
 */
export function proposalMoves(status: ProposalStatus, stage: OpportunityStage): ProposalMove[] {
  if (!isOpportunityOpen(stage)) return [];
  return PROPOSAL_TRANSITIONS[status]
    .filter((target) => !isReserved(target))
    .map((target) => {
      const text = PROPOSAL_MOVE[target];
      return { status: target, label: text?.label ?? PROPOSAL_STATUS[target].label, confirm: text?.confirm ?? '' };
    });
}

/** Una nuova versione dell'offerta si crea solo su una trattativa aperta. */
export const canAddProposal = (stage: OpportunityStage): boolean => isOpportunityOpen(stage);

// ——— Esito dopo un reindirizzamento ———

const OUTCOMES: Record<string, string> = {
  creato: 'Inserimento completato.',
  salvato: 'Modifiche salvate.',
  convertito: 'Lead convertito.',
  'da-posta': 'Lead creato dal messaggio di posta: controlla i dati e qualificalo.',
  rinnovato: 'Rinnovo registrato: la scadenza corrente è chiusa con l\'evidenza e la successiva è aperta.',
  pagato: 'Pagamento registrato: la scadenza dell\'F24 è chiusa con la quietanza come evidenza.',
  'versione-creata': 'Versione dell\'offerta creata come bozza: gli importi delle righe vengono dal listino.',
  'invio-in-attesa': 'Per questa versione c’è già una email in attesa del consenso: decidi quella dalla richiesta, oppure aspetta che la versione torni in bozza.',
};

/** Messaggio di conferma per il parametro `?esito=` lasciato da una Server Action; `null` se sconosciuto. */
export function outcomeMessage(value: string | string[] | undefined): string | null {
  const key = Array.isArray(value) ? value[0] : value;
  return key !== undefined && Object.hasOwn(OUTCOMES, key) ? (OUTCOMES[key] ?? null) : null;
}
