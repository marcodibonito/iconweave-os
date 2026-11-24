import { describe, expect, it } from 'vitest';
import {
  BANK_PAYPAL_PRESETS,
  BANK_PAYPAL_PRESET_VERIFIED,
  bankAccountCreateSchema,
  bankAccountUpdateSchema,
  bankImportProfileConfigSchema,
  bankTransactionListQuerySchema,
  internalTransferCancelSchema,
  internalTransferDiscardSchema,
} from '../src/index.js';

// Conto PayPal e giroconti (puntata 56): forma delle richieste, compatibilità dei profili salvati prima, profilo proposto.

const id = '00000000-0000-4000-8000-000000000000';

const savedBefore = {
  format: 'csv',
  delimiter: ';',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'letter', letter: 'C' } },
    description: null,
    counterparty: null,
    reference: null,
  },
} as const;

describe('conti', () => {
  it('tipo predefinito bank; identificativo del conto commerciante in maiuscolo, mai un\'email', () => {
    expect(bankAccountCreateSchema.parse({ name: 'Conto', iban: 'IT60X0542811101000000123456' })).toMatchObject({ kind: 'bank', providerAccountRef: null });
    expect(bankAccountCreateSchema.parse({ kind: 'paypal', name: 'PayPal aziendale', providerAccountRef: ' abcde12345 ' })).toMatchObject({
      kind: 'paypal',
      providerAccountRef: 'ABCDE12345',
    });
    expect(bankAccountCreateSchema.safeParse({ kind: 'paypal', name: 'PayPal', providerAccountRef: 'nome@esempio.it' }).success).toBe(false);
    expect(bankAccountCreateSchema.safeParse({ kind: 'carta', name: 'X' }).success).toBe(false);
    expect(bankAccountUpdateSchema.safeParse({ kind: 'paypal' }).success).toBe(false);
    expect(bankAccountUpdateSchema.parse({ providerAccountRef: null })).toEqual({ providerAccountRef: null });
  });
});

describe('profili', () => {
  it('un profilo salvato prima resta valido: colonne nuove nulle, nessuno stato', () => {
    const parsed = bankImportProfileConfigSchema.parse(savedBefore);
    expect(parsed.columns).toMatchObject({ time: null, fee: null, status: null, balance: null, transactionId: null });
    expect(parsed.completedStatuses).toEqual([]);
  });

  it('colonna dello stato ⇔ almeno uno stato completato; intestazioni solo con la riga delle intestazioni', () => {
    const withStatus = { ...savedBefore, columns: { ...savedBefore.columns, status: { kind: 'header', header: 'Stato' } } };
    const path = (value: unknown) => {
      const result = bankImportProfileConfigSchema.safeParse(value);
      return result.success ? null : result.error.issues[0]?.path.join('.');
    };
    expect(path(withStatus)).toBe('completedStatuses');
    expect(path({ ...withStatus, completedStatuses: ['Completata'] })).toBeNull();
    expect(path({ ...savedBefore, completedStatuses: ['Completata'] })).toBe('completedStatuses');
    expect(path({ ...withStatus, completedStatuses: ['Completata'], headerRow: null })).toBe('columns.bookingDate.header');
    expect(path({ ...withStatus, completedStatuses: Array.from({ length: 21 }, (_, i) => `S${i}`) })).toBe('completedStatuses');
  });

  it('profili proposti per PayPal: validi nelle due lingue', () => {
    for (const preset of Object.values(BANK_PAYPAL_PRESETS)) {
      expect(bankImportProfileConfigSchema.parse(preset)).toEqual(preset);
    }
    // il rapporto «Attività» vero non ha la colonna dello stato (verificato il 24/11/2026): nessuno stato richiesto
    for (const preset of Object.values(BANK_PAYPAL_PRESETS)) {
      expect(preset.columns.status).toBeNull();
      expect(preset.completedStatuses).toEqual([]);
      expect(preset.columns.type).toEqual(preset.columns.description);
    }
    expect(BANK_PAYPAL_PRESETS.it.columns).toMatchObject({
      amount: { mode: 'single', amount: { kind: 'header', header: 'Lordo' } },
      fee: { kind: 'header', header: 'Tariffa' },
      description: { kind: 'header', header: 'Descrizione' },
      reference: { kind: 'header', header: 'N. fattura pro-forma' },
      referenceId: { kind: 'header', header: 'Codice transazione di riferimento' },
    });
    expect(BANK_PAYPAL_PRESETS.en.columns).toMatchObject({
      description: { kind: 'header', header: 'Description' },
      reference: { kind: 'header', header: 'Invoice Number' },
      referenceId: { kind: 'header', header: 'Reference Txn ID' },
    });
    expect(BANK_PAYPAL_PRESET_VERIFIED).toEqual({ it: true, en: false });
  });
});

describe('movimenti e giroconti', () => {
  it('filtro dei giroconti; motivo dell\'annullamento obbligatorio, dello scarto facoltativo', () => {
    expect(bankTransactionListQuerySchema.parse({ transfer: 'none' })).toMatchObject({ transfer: 'none' });
    expect(bankTransactionListQuerySchema.safeParse({ transfer: 'tutti' }).success).toBe(false);
    expect(internalTransferCancelSchema.safeParse({ reason: '  ' }).success).toBe(false);
    expect(internalTransferDiscardSchema.parse({ outgoingTransactionId: id, incomingTransactionId: id, reason: '' })).toMatchObject({ reason: null });
  });
});
