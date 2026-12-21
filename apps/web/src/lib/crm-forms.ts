// Moduli di anagrafiche e CRM: come si leggono i campi e con quale schema dei contratti si controllano.
// Le regole sono solo quelle di @iconweave/contracts (riusate, non riscritte); qui si traduce il modulo HTML
// nel corpo della richiesta. Lo stesso controllo gira nel browser (prima dell'invio) e nella Server Action
// (prima della chiamata all'API); l'autorità resta la risposta dell'API. Provato in crm-forms.test.ts.
import {
  type ClientCreateInput,
  clientCreateSchema,
  type ClientUpdateInput,
  clientUpdateSchema,
  type ContactCreateInput,
  contactCreateSchema,
  type ContactUpdateInput,
  contactUpdateSchema,
  type FicEmailChoiceInput,
  ficEmailChoiceSchema,
  type LeadConvertInput,
  leadConvertSchema,
  type LeadCreateInput,
  leadCreateSchema,
  leadDiscardSchema,
  type LeadUpdateInput,
  leadUpdateSchema,
  type OpportunityCloseInput,
  opportunityCloseSchema,
  type OpportunityCreateInput,
  opportunityCreateSchema,
  type OpportunityUpdateInput,
  opportunityUpdateSchema,
  type ProposalCreateInput,
  proposalCreateSchema,
  type SupplierCreateInput,
  supplierCreateSchema,
  type SupplierUpdateInput,
  supplierUpdateSchema,
} from '@iconweave/contracts';
import { fromLocalDateTimeInput, normalizeAmountInput } from './format';
import { type FormState, fromSchemaIssues, type SchemaIssue } from './form-state';

/** Ciò che serve di uno schema Zod: il controllo. L'interfaccia non dipende direttamente da Zod. */
export interface ContractSchema {
  safeParse(value: unknown): { success: true } | { success: false; error: { issues: ReadonlyArray<SchemaIssue> } };
}

/** Modulo: campi mostrati, lettura dei valori, schema dei contratti. */
export interface FormSpec<Input> {
  fields: readonly string[];
  read(form: FormData): Input;
  schema: ContractSchema;
}

/** Testo del campo così com'è (stringa vuota se manca). Lo schema toglie spazi e azzera i vuoti. */
export function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

/** Casella di spunta. */
export const checked = (form: FormData, name: string): boolean => form.get(name) === 'on';

/** Testo facoltativo: assente se vuoto (per i campi che non si azzerano, come le scelte da elenco). */
function optionalText(form: FormData, name: string): string | undefined {
  const value = text(form, name).trim();
  return value === '' ? undefined : value;
}

/** Importo scritto in formato italiano ⇒ formato dell'API; vuoto resta vuoto (lo schema lo azzera). */
const amount = (form: FormData, name: string): string => normalizeAmountInput(text(form, name));

/** Messaggio dello schema per gli importi sostituito con uno adatto a chi scrive in formato italiano. */
export const AMOUNT_MESSAGE = 'Importo non valido: per esempio 1.250,00 (al massimo 2 decimali, non negativo)';

const AMOUNT_FIELDS = ['amount', 'estimatedValue', 'opportunity.estimatedValue', 'totalAmount', 'unitAmount'];

/**
 * Controlla l'input con lo schema dei contratti: `null` se va bene, altrimenti lo stato con gli errori di campo.
 */
export function check<Input>(spec: FormSpec<Input>, input: Input): FormState | null {
  const result = spec.schema.safeParse(input);
  if (result.success) return null;
  const state = fromSchemaIssues(result.error.issues, spec.fields);
  for (const field of AMOUNT_FIELDS) {
    if (state.fieldErrors[field] !== undefined) state.fieldErrors[field] = AMOUNT_MESSAGE;
  }
  return state;
}

/** Legge e controlla il modulo. */
export function prepare<Input>(spec: FormSpec<Input>, form: FormData): { ok: true; input: Input } | { ok: false; state: FormState } {
  const input = spec.read(form);
  const state = check(spec, input);
  return state ? { ok: false, state } : { ok: true, input };
}

// ——— Clienti ———

const CLIENT_TEXT_FIELDS = [
  'vatNumber',
  'taxCode',
  'sdiCode',
  'pec',
  'email',
  'phone',
  'address',
  'city',
  'province',
  'postalCode',
] as const;

type ClientTextField = (typeof CLIENT_TEXT_FIELDS)[number];

function clientTexts(form: FormData, prefix = ''): Record<ClientTextField, string> {
  const values = {} as Record<ClientTextField, string>;
  for (const field of CLIENT_TEXT_FIELDS) values[field] = text(form, `${prefix}${field}`);
  return values;
}

export const CLIENT_FIELDS = ['kind', 'name', ...CLIENT_TEXT_FIELDS, 'country', 'status'] as const;

export const clientCreateSpec: FormSpec<ClientCreateInput> = {
  fields: CLIENT_FIELDS,
  schema: clientCreateSchema,
  read: (form) => {
    const status = optionalText(form, 'status');
    return {
      kind: text(form, 'kind') as ClientCreateInput['kind'],
      name: text(form, 'name'),
      ...clientTexts(form),
      country: text(form, 'country'),
      ...(status === undefined ? {} : { status: status as NonNullable<ClientCreateInput['status']> }),
    };
  },
};

/** Modifica: il modulo mostra tutti i campi, quindi li invia tutti (un campo svuotato si azzera). */
export const clientUpdateSpec: FormSpec<ClientUpdateInput> = {
  fields: CLIENT_FIELDS,
  schema: clientUpdateSchema,
  read: (form) => ({
    kind: text(form, 'kind') as NonNullable<ClientUpdateInput['kind']>,
    name: text(form, 'name'),
    ...clientTexts(form),
    country: text(form, 'country'),
    status: text(form, 'status') as NonNullable<ClientUpdateInput['status']>,
  }),
};

/** Solo il cambio di stato (disattiva, riattiva). */
export const clientStatusSpec: FormSpec<ClientUpdateInput> = {
  fields: ['status'],
  schema: clientUpdateSchema,
  read: (form) => ({ status: text(form, 'status') as NonNullable<ClientUpdateInput['status']> }),
};

/** Indirizzo scelto tra quelli trovati in Fatture in Cloud: nessun campo da correggere, un errore va in cima. */
export const ficEmailChoiceSpec: FormSpec<FicEmailChoiceInput> = {
  fields: [],
  schema: ficEmailChoiceSchema,
  read: (form) => ({ address: text(form, 'address') }),
};

export const CONTACT_FIELDS = ['fullName', 'role', 'email', 'phone', 'isPrimary'] as const;

export const contactCreateSpec: FormSpec<ContactCreateInput> = {
  fields: CONTACT_FIELDS,
  schema: contactCreateSchema,
  read: (form) => ({
    fullName: text(form, 'fullName'),
    role: text(form, 'role'),
    email: text(form, 'email'),
    phone: text(form, 'phone'),
    isPrimary: checked(form, 'isPrimary'),
  }),
};

/** Modifica del referente. Il principale non si toglie da qui: si sceglie un altro principale. */
export const contactUpdateSpec: FormSpec<ContactUpdateInput> = {
  fields: CONTACT_FIELDS,
  schema: contactUpdateSchema,
  read: (form) => ({
    fullName: text(form, 'fullName'),
    role: text(form, 'role'),
    email: text(form, 'email'),
    phone: text(form, 'phone'),
    ...(checked(form, 'isPrimary') ? { isPrimary: true } : {}),
  }),
};

export const contactPrimarySpec: FormSpec<ContactUpdateInput> = {
  fields: [],
  schema: contactUpdateSchema,
  read: () => ({ isPrimary: true }),
};

// ——— Fornitori ———

const SUPPLIER_TEXT = (form: FormData) => ({
  vatNumber: text(form, 'vatNumber'),
  taxCode: text(form, 'taxCode'),
  email: text(form, 'email'),
  phone: text(form, 'phone'),
});

export const SUPPLIER_FIELDS = ['kind', 'name', 'vatNumber', 'taxCode', 'email', 'phone', 'status'] as const;

export const supplierCreateSpec: FormSpec<SupplierCreateInput> = {
  fields: SUPPLIER_FIELDS,
  schema: supplierCreateSchema,
  read: (form) => {
    const status = optionalText(form, 'status');
    return {
      kind: text(form, 'kind') as SupplierCreateInput['kind'],
      name: text(form, 'name'),
      ...SUPPLIER_TEXT(form),
      ...(status === undefined ? {} : { status: status as NonNullable<SupplierCreateInput['status']> }),
    };
  },
};

/**
 * Modifica, tipo compreso (fornitore ⇄ agente di vendita): l'API decide se il cambio è ammesso e, se non lo è,
 * risponde sul campo `kind`. Un modulo senza il campo del tipo non lo invia.
 */
export const supplierUpdateSpec: FormSpec<SupplierUpdateInput> = {
  fields: SUPPLIER_FIELDS,
  schema: supplierUpdateSchema,
  read: (form) => {
    const kind = optionalText(form, 'kind');
    return {
      ...(kind === undefined ? {} : { kind: kind as NonNullable<SupplierUpdateInput['kind']> }),
      name: text(form, 'name'),
      ...SUPPLIER_TEXT(form),
      status: text(form, 'status') as NonNullable<SupplierUpdateInput['status']>,
    };
  },
};

export const supplierStatusSpec: FormSpec<SupplierUpdateInput> = {
  fields: ['status'],
  schema: supplierUpdateSchema,
  read: (form) => ({ status: text(form, 'status') as NonNullable<SupplierUpdateInput['status']> }),
};

// ——— Lead ———

export const LEAD_FIELDS = [
  'source',
  'sourceRef',
  'receivedAt',
  'contactName',
  'companyName',
  'email',
  'phone',
  'message',
  'legalBasis',
  'status',
] as const;

const leadTexts = (form: FormData) => ({
  sourceRef: text(form, 'sourceRef'),
  contactName: text(form, 'contactName'),
  companyName: text(form, 'companyName'),
  email: text(form, 'email'),
  phone: text(form, 'phone'),
  message: text(form, 'message'),
});

export const leadCreateSpec: FormSpec<LeadCreateInput> = {
  fields: LEAD_FIELDS,
  schema: leadCreateSchema,
  read: (form) => {
    const source = optionalText(form, 'source');
    const status = optionalText(form, 'status');
    return {
      ...(source === undefined ? {} : { source: source as NonNullable<LeadCreateInput['source']> }),
      ...leadTexts(form),
      receivedAt: fromLocalDateTimeInput(text(form, 'receivedAt')),
      legalBasis: text(form, 'legalBasis'),
      ...(status === undefined ? {} : { status: status as NonNullable<LeadCreateInput['status']> }),
    };
  },
};

/** Modifica dei dati del lead; lo stato si cambia con le azioni di qualifica. */
export const leadUpdateSpec: FormSpec<LeadUpdateInput> = {
  fields: LEAD_FIELDS.filter((field) => field !== 'status'),
  schema: leadUpdateSchema,
  read: (form) => ({
    source: text(form, 'source') as NonNullable<LeadUpdateInput['source']>,
    ...leadTexts(form),
    receivedAt: fromLocalDateTimeInput(text(form, 'receivedAt')),
    legalBasis: text(form, 'legalBasis'),
  }),
};

/** Qualifica: solo il cambio di stato tra gli stati aperti. */
export const leadStatusSpec: FormSpec<LeadUpdateInput> = {
  fields: ['status'],
  schema: leadUpdateSchema,
  read: (form) => ({ status: text(form, 'status') as NonNullable<LeadUpdateInput['status']> }),
};

export const leadDiscardSpec: FormSpec<{ reason: string }> = {
  fields: ['reason'],
  schema: leadDiscardSchema,
  read: (form) => ({ reason: text(form, 'reason') }),
};

const OPPORTUNITY_DRAFT_FIELDS = ['title', 'estimatedValue', 'currency', 'expectedCloseDate', 'salesAgentId'] as const;

export const LEAD_CONVERT_FIELDS = [
  'mode',
  'clientId',
  ...CLIENT_FIELDS.map((field) => `client.${field}`),
  'withOpportunity',
  ...OPPORTUNITY_DRAFT_FIELDS.map((field) => `opportunity.${field}`),
] as const;

/**
 * Conversione: `mode` sceglie tra cliente esistente (`clientId`) e nuovo (campi `client.*`);
 * la trattativa (`opportunity.*`) si invia solo se richiesta.
 */
export const leadConvertSpec: FormSpec<LeadConvertInput> = {
  fields: LEAD_CONVERT_FIELDS,
  schema: leadConvertSchema,
  read: (form) => {
    const input: LeadConvertInput = {};
    if (text(form, 'mode') === 'existing') {
      input.clientId = text(form, 'clientId');
    } else {
      const status = optionalText(form, 'client.status');
      input.client = {
        kind: text(form, 'client.kind') as ClientCreateInput['kind'],
        name: text(form, 'client.name'),
        ...clientTexts(form, 'client.'),
        country: text(form, 'client.country'),
        ...(status === undefined ? {} : { status: status as NonNullable<ClientCreateInput['status']> }),
      };
    }
    if (checked(form, 'withOpportunity')) {
      input.opportunity = {
        title: text(form, 'opportunity.title'),
        estimatedValue: amount(form, 'opportunity.estimatedValue'),
        currency: text(form, 'opportunity.currency'),
        expectedCloseDate: text(form, 'opportunity.expectedCloseDate'),
        salesAgentId: text(form, 'opportunity.salesAgentId'),
      };
    }
    return input;
  },
};

/** Campo dell'API nella conversione ⇒ campo del modulo: i doppioni del cliente nuovo stanno sotto `client.`. */
export function convertFieldName(field: string, mode: 'new' | 'existing'): string {
  if (field === 'clientId') return 'clientId';
  if (field === 'salesAgentId') return 'opportunity.salesAgentId';
  return mode === 'new' && (CLIENT_FIELDS as readonly string[]).includes(field) ? `client.${field}` : field;
}

// ——— Trattative e offerte ———

const opportunityDraft = (form: FormData) => ({
  title: text(form, 'title'),
  estimatedValue: amount(form, 'estimatedValue'),
  currency: text(form, 'currency'),
  expectedCloseDate: text(form, 'expectedCloseDate'),
  salesAgentId: text(form, 'salesAgentId'),
});

export const opportunityCreateSpec: FormSpec<OpportunityCreateInput> = {
  fields: ['clientId', ...OPPORTUNITY_DRAFT_FIELDS],
  schema: opportunityCreateSchema,
  read: (form) => ({ clientId: text(form, 'clientId'), ...opportunityDraft(form) }),
};

export const opportunityUpdateSpec: FormSpec<OpportunityUpdateInput> = {
  fields: OPPORTUNITY_DRAFT_FIELDS,
  schema: opportunityUpdateSchema,
  read: (form) => opportunityDraft(form),
};

export const opportunityCloseSpec: FormSpec<OpportunityCloseInput> = {
  fields: ['reason'],
  schema: opportunityCloseSchema,
  read: (form) =>
    text(form, 'outcome') === 'lost' ? { outcome: 'lost', reason: text(form, 'reason') } : { outcome: 'won' },
};

/** Righe di una versione al massimo (come lo schema dei contratti). */
export const PROPOSAL_ITEM_FIELDS = [
  'catalogItemId',
  'quantity',
  'code',
  'description',
  'unit',
  'unitAmount',
  'kind',
  'discountPercent',
  'vatRate',
  'vatNature',
] as const;

type ProposalItemInput = NonNullable<ProposalCreateInput['items']>[number];

/** Testo facoltativo: assente se vuoto. */
const present = (form: FormData, name: string): string | undefined => optionalText(form, name);

/**
 * Righe della versione dal modulo: `itemCount` dice quante, ognuna con i campi `items.N.*`. Con la voce del listino
 * (`items.N.catalogItemId`) si manda solo la quantità: codice, descrizione, unità e importo li prende l'API dalla voce.
 * Una riga scritta a mano manda descrizione, unità, importo, tipo (prodotto o lavoro, scelto: nessun valore
 * predefinito) e il codice se c'è; la riga dal listino non manda il tipo (lo copia l'API dalla voce). Le quantità e gli importi si scrivono
 * anche con la virgola. Sconto e IVA (migrazione 0035): lo sconto in percentuale per ogni riga (vuoto ⇒ non si manda,
 * vale 0); aliquota e natura solo per la riga scritta a mano (la natura solo con l'aliquota 0); la riga dal listino le
 * prende dalla voce.
 */
export function readProposalItems(form: FormData): NonNullable<ProposalCreateInput['items']> {
  const count = Number.parseInt(text(form, 'itemCount'), 10);
  if (!Number.isInteger(count) || count <= 0) return [];
  const items: NonNullable<ProposalCreateInput['items']> = [];
  for (let index = 0; index < Math.min(count, 101); index++) {
    const prefix = `items.${index}.`;
    const quantity = normalizeAmountInput(text(form, `${prefix}quantity`));
    const discount = present(form, `${prefix}discountPercent`);
    const discountPercent = discount === undefined ? {} : { discountPercent: discount.replace(',', '.') };
    const catalogItemId = present(form, `${prefix}catalogItemId`);
    if (catalogItemId !== undefined) {
      items.push({ catalogItemId, quantity, ...discountPercent });
      continue;
    }
    const code = present(form, `${prefix}code`);
    const description = present(form, `${prefix}description`);
    const unit = present(form, `${prefix}unit`);
    const unitAmount = amount(form, `${prefix}unitAmount`);
    const kind = present(form, `${prefix}kind`);
    const vatRate = present(form, `${prefix}vatRate`);
    const vatNature = vatRate === '0' ? present(form, `${prefix}vatNature`) : undefined;
    items.push({
      quantity,
      ...(code === undefined ? {} : { code }),
      ...(description === undefined ? {} : { description }),
      ...(unit === undefined ? {} : { unit: unit as NonNullable<ProposalCreateInput['items']>[number]['unit'] }),
      ...(unitAmount === '' ? {} : { unitAmount }),
      ...(kind === undefined ? {} : { kind: kind as ProposalItemInput['kind'] }),
      ...discountPercent,
      ...(vatRate === undefined ? {} : { vatRate }),
      ...(vatNature === undefined ? {} : { vatNature: vatNature as ProposalItemInput['vatNature'] }),
    });
  }
  return items;
}

export const proposalCreateSpec: FormSpec<ProposalCreateInput> = {
  fields: ['amount', 'currency', 'validUntil', 'documentRef', 'subject', 'body', 'items', 'items.*'],
  schema: proposalCreateSchema,
  read: (form) => {
    const items = readProposalItems(form);
    const typed = amount(form, 'amount');
    return {
      // Si manda solo se scritto: con le righe lo calcola l'API (se scritto deve coincidere con la somma), senza righe
      // lo schema lo chiede.
      ...(typed === '' ? {} : { amount: typed }),
      currency: text(form, 'currency'),
      validUntil: text(form, 'validUntil'),
      documentRef: text(form, 'documentRef'),
      subject: text(form, 'subject'),
      body: text(form, 'body'),
      ...(items.length > 0 ? { items } : {}),
    };
  },
};

/** Moduli che una pagina (componente server) può indicare per nome al modulo nel browser. */
export const FORM_SPECS = {
  clientCreate: clientCreateSpec,
  clientUpdate: clientUpdateSpec,
  contactCreate: contactCreateSpec,
  contactUpdate: contactUpdateSpec,
  supplierCreate: supplierCreateSpec,
  supplierUpdate: supplierUpdateSpec,
  leadCreate: leadCreateSpec,
  leadUpdate: leadUpdateSpec,
  leadDiscard: leadDiscardSpec,
  leadConvert: leadConvertSpec,
  opportunityCreate: opportunityCreateSpec,
  opportunityUpdate: opportunityUpdateSpec,
  opportunityClose: opportunityCloseSpec,
  proposalCreate: proposalCreateSpec,
} as const;

export type FormSpecName = keyof typeof FORM_SPECS;
