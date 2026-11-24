import { bankImportProfileConfigSchema } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { describeProfile, paypalPresetConfig, presetLanguageOf, profileFieldOf, profileFieldOfApi, profileFormValues, profileFromForm } from './bank-profile-forms';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const csvBase = {
  delimiter: ';',
  encoding: 'utf-8',
  headerRow: '1',
  skipTop: '0',
  skipBottom: '0',
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columnsBy: 'header',
  amountMode: 'single',
  'col.bookingDate': 'Data',
  'col.amount': 'Importo',
};

describe('modulo del profilo ⇒ profilo dei contratti', () => {
  it('CSV con importo unico per intestazione', () => {
    const result = profileFromForm(form(csvBase), 'csv');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.format).toBe('csv');
    expect(result.config.columns.amount).toEqual({ mode: 'single', amount: { kind: 'header', header: 'Importo' } });
    expect(result.config.columns.valueDate).toBeNull();
  });

  it('Excel con dare e avere per lettera, foglio per nome', () => {
    const result = profileFromForm(
      form({
        ...csvBase,
        sheetKind: 'name',
        sheetName: 'Movimenti',
        headerRow: '',
        columnsBy: 'letter',
        amountMode: 'debit_credit',
        'col.bookingDate': 'a',
        'col.amount': '',
        'col.debit': 'C',
        'col.credit': 'D',
      }),
      'xlsx',
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.config.format !== 'xlsx') return;
    expect(result.config.sheet).toEqual({ kind: 'name', name: 'Movimenti' });
    expect(result.config.headerRow).toBeNull();
    expect(result.config.columns.bookingDate).toEqual({ kind: 'letter', letter: 'A' });
  });

  it('colonne obbligatorie mancanti: errore sul campo della colonna', () => {
    const result = profileFromForm(form({ ...csvBase, amountMode: 'debit_credit', 'col.debit': 'Dare' }), 'csv');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.fieldErrors)).toEqual(['col.credit']);
  });

  it('separatori uguali: errore sul separatore delle migliaia', () => {
    const result = profileFromForm(form({ ...csvBase, thousandsSeparator: ',' }), 'csv');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors.thousandsSeparator).toBeTruthy();
  });

  it('intestazioni senza riga delle intestazioni: errore sulla colonna', () => {
    const result = profileFromForm(form({ ...csvBase, headerRow: '' }), 'csv');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors).some((key) => key.startsWith('col.'))).toBe(true);
  });

  it('valori fuori dalle scelte chiuse si rifiutano', () => {
    const result = profileFromForm(form({ ...csvBase, dateFormat: 'mm/dd/yyyy', delimiter: '#' }), 'csv');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.dateFormat).toBeTruthy();
      expect(result.fieldErrors.delimiter).toBeTruthy();
    }
  });
});

describe('profilo salvato ⇒ valori del modulo, andata e ritorno', () => {
  it('stesso profilo dopo il giro', () => {
    const config = bankImportProfileConfigSchema.parse({
      format: 'xlsx',
      sheet: { kind: 'index', index: 2 },
      headerRow: 3,
      skipTop: 1,
      skipBottom: 2,
      dateFormat: 'excel_serial',
      decimalSeparator: '.',
      thousandsSeparator: 'none',
      columns: {
        bookingDate: { kind: 'header', header: 'Data' },
        valueDate: null,
        amount: { mode: 'debit_credit', debit: { kind: 'header', header: 'Uscite' }, credit: { kind: 'header', header: 'Entrate' } },
        description: { kind: 'header', header: 'Causale' },
        counterparty: null,
        reference: null,
      },
    });
    const values = profileFormValues(config, 'xlsx');
    const data = form({
      headerRow: values.headerRow,
      skipTop: values.skipTop,
      skipBottom: values.skipBottom,
      dateFormat: values.dateFormat,
      decimalSeparator: values.decimalSeparator,
      thousandsSeparator: values.thousandsSeparator,
      sheetKind: values.sheetKind,
      sheetIndex: values.sheetIndex,
      sheetName: values.sheetName,
      columnsBy: values.columnsBy,
      amountMode: values.amountMode,
      ...Object.fromEntries(Object.entries(values.columns).map(([name, value]) => [`col.${name}`, value])),
    });
    const back = profileFromForm(data, 'xlsx');
    expect(back).toEqual({ ok: true, config });
    expect(describeProfile(config)).toBe('foglio 2; intestazioni alla riga 3; date Numero di serie di Excel (46326); dare e avere');
  });

  it('senza profilo: valori proposti, CSV per intestazione', () => {
    const values = profileFormValues(null, 'csv');
    expect(values.columnsBy).toBe('header');
    expect(values.headerRow).toBe('1');
  });
});

describe('percorsi degli errori ⇒ campi del modulo', () => {
  it('colonne, foglio e campi semplici', () => {
    expect(profileFieldOf(['columns', 'amount', 'debit', 'letter'])).toBe('col.debit');
    expect(profileFieldOf(['columns', 'amount', 'amount'])).toBe('col.amount');
    expect(profileFieldOf(['columns', 'valueDate', 'header'])).toBe('col.valueDate');
    expect(profileFieldOf(['sheet', 'name'])).toBe('sheetName');
    expect(profileFieldOf(['skipTop'])).toBe('skipTop');
    expect(profileFieldOfApi('config.columns.amount.credit.header')).toBe('col.credit');
    expect(profileFieldOfApi('profile.dateFormat')).toBe('dateFormat');
  });
});

describe('rapporto delle attività (PayPal, puntata 56)', () => {
  it('colonne facoltative e stati completati, uno per riga', () => {
    const result = profileFromForm(
      form({ ...csvBase, 'col.fee': 'Tariffa', 'col.status': 'Stato', 'col.transactionId': 'Codice transazione', completedStatuses: ' Completata \n\nCompleted\n' }),
      'csv',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.columns.fee).toEqual({ kind: 'header', header: 'Tariffa' });
    expect(result.config.columns.balance).toBeNull();
    expect(result.config.completedStatuses).toEqual(['Completata', 'Completed']);
    expect(describeProfile(result.config)).toContain('rapporto delle attività');
  });

  it('colonna dello stato senza stati completati ⇒ errore sul campo', () => {
    const result = profileFromForm(form({ ...csvBase, 'col.status': 'Stato' }), 'csv');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors.completedStatuses).toBeDefined();
  });

  it('profilo proposto: andata e ritorno dal modulo, anche in Excel', () => {
    for (const format of ['csv', 'xlsx'] as const) {
      const config = paypalPresetConfig('it', format);
      const values = profileFormValues(config, format);
      expect(values.columns.fee).toBe('Tariffa');
      expect(values.columns.type).toBe('Descrizione');
      expect(values.columns.status).toBe('');
      expect(values.completedStatuses).toBe('');
      const data: Record<string, string> = {
        headerRow: values.headerRow,
        skipTop: values.skipTop,
        skipBottom: values.skipBottom,
        dateFormat: values.dateFormat,
        decimalSeparator: values.decimalSeparator,
        thousandsSeparator: values.thousandsSeparator,
        delimiter: values.delimiter,
        encoding: values.encoding,
        sheetKind: values.sheetKind,
        sheetIndex: values.sheetIndex,
        columnsBy: values.columnsBy,
        amountMode: values.amountMode,
        completedStatuses: values.completedStatuses,
        ...Object.fromEntries(Object.entries(values.columns).filter(([, value]) => value !== '').map(([name, value]) => [`col.${name}`, value])),
      };
      const result = profileFromForm(form(data), format);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.config).toEqual(bankImportProfileConfigSchema.parse(config));
    }
  });

  it('lingua del profilo proposto dall’indirizzo', () => {
    expect(presetLanguageOf('paypal-it')).toBe('it');
    expect(presetLanguageOf('paypal-en')).toBe('en');
    expect(presetLanguageOf('altro')).toBeNull();
    expect(presetLanguageOf(undefined)).toBeNull();
  });
});
