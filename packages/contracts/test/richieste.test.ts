import { describe, expect, it } from 'vitest';
import {
  clientCreateSchema,
  clientListQuerySchema,
  clientUpdateSchema,
  contactCreateSchema,
  leadConvertSchema,
  leadCreateSchema,
  leadUpdateSchema,
  opportunityCloseSchema,
  PROPOSAL_TRANSITIONS,
  proposalCreateSchema,
  proposalStatusChangeSchema,
  RESERVED_PROPOSAL_STATUSES,
  supplierCreateSchema,
  supplierUpdateSchema,
} from '../src/index.js';

describe('cliente', () => {
  it('creazione: normalizza i campi e applica i valori predefiniti', () => {
    const parsed = clientCreateSchema.parse({
      kind: 'company',
      name: '  Rossi Srl ',
      vatNumber: 'IT12345678903',
      sdiCode: '',
      province: 'na',
      postalCode: '80078',
    });
    expect(parsed).toMatchObject({
      kind: 'company',
      name: 'Rossi Srl',
      vatNumber: '12345678903',
      sdiCode: null,
      province: 'NA',
      country: 'IT',
      status: 'prospect',
    });
  });

  it('il nome è obbligatorio e non può essere solo spazi', () => {
    expect(clientCreateSchema.safeParse({ kind: 'company', name: '   ' }).success).toBe(false);
  });

  it('campi sconosciuti, organizationId compreso, sono rifiutati', () => {
    const result = clientCreateSchema.safeParse({ kind: 'person', name: 'Mario', organizationId: crypto.randomUUID() });
    expect(result.success).toBe(false);
  });

  it('un cliente non nasce disattivato', () => {
    expect(clientCreateSchema.safeParse({ kind: 'person', name: 'Mario', status: 'inactive' }).success).toBe(false);
  });

  it('modifica: i campi assenti restano assenti, la stringa vuota azzera', () => {
    expect(clientUpdateSchema.parse({ email: '' })).toEqual({ email: null });
    expect(clientUpdateSchema.parse({})).toEqual({});
    expect(clientUpdateSchema.parse({ status: 'inactive' })).toEqual({ status: 'inactive' });
  });

  it('modifica: il nome e il paese non si azzerano', () => {
    expect(clientUpdateSchema.safeParse({ name: '' }).success).toBe(false);
    expect(clientUpdateSchema.safeParse({ country: null }).success).toBe(false);
  });

  it('referente: il nome è obbligatorio, principale per difetto no', () => {
    expect(contactCreateSchema.parse({ fullName: 'Anna Bianchi' })).toMatchObject({ isPrimary: false });
    expect(contactCreateSchema.safeParse({ fullName: '' }).success).toBe(false);
  });
});

describe('elenchi', () => {
  it('limit predefinito 50 e massimo MAX_LIMIT (1000); offset dal primo', () => {
    expect(clientListQuerySchema.parse({})).toMatchObject({ limit: 50, offset: 0 });
    expect(clientListQuerySchema.parse({ limit: '100', offset: '20' })).toMatchObject({ limit: 100, offset: 20 });
    expect(clientListQuerySchema.parse({ limit: '1000' })).toMatchObject({ limit: 1000 });
    expect(clientListQuerySchema.safeParse({ limit: '1001' }).success).toBe(false);
    expect(clientListQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(clientListQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
    expect(clientListQuerySchema.safeParse({ limit: 'dieci' }).success).toBe(false);
  });

  it('ricerca vuota equivale ad assente; filtri per stato e tipo', () => {
    expect(clientListQuerySchema.parse({ q: '  ' }).q).toBeUndefined();
    expect(clientListQuerySchema.parse({ status: 'active', kind: 'company' })).toMatchObject({
      status: 'active',
      kind: 'company',
    });
    expect(clientListQuerySchema.safeParse({ status: 'chiuso' }).success).toBe(false);
  });
});

describe('fornitore', () => {
  it('tipo fornitore o agente di vendita', () => {
    expect(supplierCreateSchema.parse({ kind: 'sales_agent', name: 'Luca Verdi' })).toMatchObject({
      kind: 'sales_agent',
      status: 'active',
    });
    expect(supplierCreateSchema.safeParse({ kind: 'agent', name: 'Luca' }).success).toBe(false);
  });

  it('il tipo si cambia con una modifica, solo con i due valori ammessi', () => {
    expect(supplierUpdateSchema.parse({ kind: 'supplier' })).toEqual({ kind: 'supplier' });
    expect(supplierUpdateSchema.parse({ kind: 'sales_agent', name: 'Luca' })).toEqual({ kind: 'sales_agent', name: 'Luca' });
    expect(supplierUpdateSchema.parse({ name: 'Luca' })).not.toHaveProperty('kind');
    expect(supplierUpdateSchema.safeParse({ kind: 'agente' }).success).toBe(false);
    expect(supplierUpdateSchema.safeParse({ kind: '' }).success).toBe(false);
  });
});

describe('lead', () => {
  const base = { legalBasis: 'Richiesta di contatto spontanea', contactName: 'Paolo Neri' };

  it('creazione manuale con valori predefiniti', () => {
    expect(leadCreateSchema.parse(base)).toMatchObject({ source: 'manual', status: 'new' });
  });

  it('la base del contatto è obbligatoria', () => {
    expect(leadCreateSchema.safeParse({ contactName: 'Paolo' }).success).toBe(false);
  });

  it('serve almeno un riferimento: nome, azienda, email o telefono', () => {
    expect(leadCreateSchema.safeParse({ legalBasis: 'x', message: 'ciao' }).success).toBe(false);
  });

  it('scartato e convertito non si impostano con la modifica', () => {
    expect(leadUpdateSchema.safeParse({ status: 'discarded' }).success).toBe(false);
    expect(leadUpdateSchema.safeParse({ status: 'converted' }).success).toBe(false);
    expect(leadUpdateSchema.parse({ status: 'qualified' })).toEqual({ status: 'qualified' });
  });

  it('conversione: un cliente esistente oppure uno nuovo, non entrambi né nessuno', () => {
    const clientId = crypto.randomUUID();
    expect(leadConvertSchema.safeParse({ clientId }).success).toBe(true);
    expect(leadConvertSchema.safeParse({ client: { kind: 'company', name: 'Neri Spa' } }).success).toBe(true);
    expect(leadConvertSchema.safeParse({}).success).toBe(false);
    expect(leadConvertSchema.safeParse({ clientId, client: { kind: 'company', name: 'Neri Spa' } }).success).toBe(false);
  });
});

describe('trattativa e offerta', () => {
  it('persa richiede il motivo, vinta no', () => {
    expect(opportunityCloseSchema.safeParse({ outcome: 'won' }).success).toBe(true);
    expect(opportunityCloseSchema.safeParse({ outcome: 'lost' }).success).toBe(false);
    expect(opportunityCloseSchema.safeParse({ outcome: 'lost', reason: '  ' }).success).toBe(false);
    expect(opportunityCloseSchema.parse({ outcome: 'lost', reason: ' Prezzo ' })).toEqual({
      outcome: 'lost',
      reason: 'Prezzo',
    });
  });

  it('offerta: importo come stringa decimale obbligatorio', () => {
    expect(proposalCreateSchema.parse({ amount: '1500.00' })).toMatchObject({ amount: '1500.00' });
    expect(proposalCreateSchema.safeParse({ amount: 1500 }).success).toBe(false);
  });

  it('gli stati riservati sono riconosciuti dallo schema: il rifiuto (422) spetta all\'API', () => {
    expect(proposalStatusChangeSchema.safeParse({ status: 'approved' }).success).toBe(true);
    expect(RESERVED_PROPOSAL_STATUSES).toEqual(['pending_approval', 'approved']);
  });

  it('transizioni manuali: da bozza o inviata, mai verso gli stati riservati', () => {
    expect(PROPOSAL_TRANSITIONS.draft).toEqual(['sent', 'expired']);
    expect(PROPOSAL_TRANSITIONS.sent).toEqual(['accepted', 'rejected', 'expired']);
    for (const targets of Object.values(PROPOSAL_TRANSITIONS)) {
      for (const status of RESERVED_PROPOSAL_STATUSES) expect(targets).not.toContain(status);
    }
  });
});
