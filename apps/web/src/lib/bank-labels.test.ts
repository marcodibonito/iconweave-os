import { BANK_STATEMENT_ERROR_REASONS, type BankStatementUploadResponse } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { accountLabel, balanceSourceText, groupIban, skippedText, importFormatText, previousImportText, statementErrorText, uploadErrorState, uploadPrecheck, uploadSuccessState } from './bank-labels';

describe('motivi del rifiuto di un estratto', () => {
  it.each(BANK_STATEMENT_ERROR_REASONS)('%s ha una frase in parole', (reason) => {
    const text = statementErrorText(reason, {});
    expect(text.length).toBeGreaterThan(10);
    expect(text).not.toContain(reason);
  });

  it('saldi che non tornano: i tre numeri e il punto, numerato da 1 come lo dà l’API', () => {
    const text = statementErrorText('CAMT_BALANCE_MISMATCH', { statement: 2, openingBalance: '100.00', movementsTotal: '-20.50', closingBalance: '-1.00' });
    expect(text).toContain('estratto 2');
    expect(text).toMatch(/100,00/);
    expect(text).toMatch(/20,50.*a debito/);
    expect(text).toMatch(/1,00.*a debito/);
    expect(text).toContain('non si carica nulla');
  });

  it('dato mancante: campo e movimento', () => {
    expect(statementErrorText('CAMT_FIELD_MISSING', { field: 'BookgDt', statement: 1, entry: 3 })).toBe(
      'Manca un dato obbligatorio (BookgDt) (movimento 3 dell’estratto 1).',
    );
  });

  it('dettagli di tipo sbagliato si ignorano', () => {
    expect(statementErrorText('CAMT_FIELD_INVALID', { field: { x: 1 } })).toBe('Un dato non è valido.');
  });
});

describe('errori dei file CSV ed Excel: riga e colonna in parole', () => {
  it('data non valida con riga, colonna e campo', () => {
    const text = statementErrorText('ROW_DATE_INVALID', { row: 6, column: 'A', field: 'bookingDate' });
    expect(text).toContain('alla riga 6, colonna A');
    expect(text).toContain('data dell’operazione');
    expect(text).toMatch(/formato della data/);
  });

  it('saldi scritti che non tornano', () => {
    const text = statementErrorText('BALANCE_MISMATCH', { openingBalance: '100.00', movementsTotal: '20.00', closingBalance: '130.00' });
    expect(text).toMatch(/100,00/);
    expect(text).toMatch(/130,00/);
  });

  it('dare e avere pieni insieme, solo la riga', () => {
    expect(statementErrorText('ROW_BOTH_DEBIT_CREDIT', { row: 4 })).toContain('alla riga 4');
  });
});

describe('risposta d’errore dell’API in parole', () => {
  it('profilo mancante: rimando al profilo del formato, errore sul conto', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const state = uploadErrorState(422, { code: 'BANK_PROFILE_MISSING', accountId: id, format: 'xlsx' });
    expect(state.formError).toMatch(/Excel/);
    expect(state.fieldErrors.accountId).toBeTruthy();
    expect(state.results?.[0]?.href).toBe(`/banca/conti/${id}/profilo?formato=xlsx`);
    expect(uploadErrorState(422, { code: 'BANK_PROFILE_MISSING', accountId: '../x', format: 'csv' }).results).toBeUndefined();
  });

  it('profilo cambiato durante il caricamento', () => {
    expect(uploadErrorState(409, { code: 'BANK_PROFILE_VERSION_CONFLICT' }).formError).toMatch(/carica di nuovo/);
  });

  it('saldo scritto male: errore accanto al campo', () => {
    const state = uploadErrorState(400, { code: 'DATA_INVALID', field: 'openingBalance', message: 'Un importo come 1234,56' });
    expect(state.fieldErrors.openingBalance).toBe('Un importo come 1234,56');
  });

  it('estratto non valido: motivo noto in parole e codice del motivo', () => {
    const state = uploadErrorState(422, { code: 'BANK_STATEMENT_INVALID', reason: 'CAMT_DTD_FORBIDDEN', details: {} });
    expect(state.status).toBe('error');
    expect(state.formError).toBe('Il file non si carica.');
    expect(state.formErrorDetails?.[0]).toMatch(/DOCTYPE/);
    expect(state.errorCode).toBe('CAMT_DTD_FORBIDDEN');
  });

  it('motivo sconosciuto: il messaggio dell’API, nient’altro', () => {
    const state = uploadErrorState(422, { code: 'BANK_STATEMENT_INVALID', reason: 'ALTRO', message: 'Estratto non valido.' });
    expect(state.formError).toBe('Estratto non valido.');
  });

  it('conto non registrato: rimando alla registrazione', () => {
    const state = uploadErrorState(422, { code: 'BANK_ACCOUNT_UNKNOWN', ibanMasked: 'IT60 •••• 3456', accountId: null });
    expect(state.formError).toContain('IT60 •••• 3456');
    expect(state.results?.[0]?.href).toBe('/banca/conti/nuovo');
  });

  it('conto disattivato: rimando al conto; un id malformato non diventa un collegamento', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect(uploadErrorState(422, { code: 'BANK_ACCOUNT_UNKNOWN', ibanMasked: 'IT60 •••• 3456', accountId: id }).results?.[0]?.href).toBe(`/banca/conti/${id}`);
    const hostile = uploadErrorState(422, { code: 'BANK_ACCOUNT_UNKNOWN', ibanMasked: '<b>x</b>', accountId: '../../impostazioni' });
    expect(hostile.results?.[0]?.href).toBe('/banca/conti/nuovo');
    expect(hostile.formError).not.toContain('<b>');
  });

  it('file già caricato: rimando al caricamento di prima', () => {
    const id = '66666666-7777-4888-9999-000000000000';
    const state = uploadErrorState(409, { code: 'BANK_STATEMENT_DUPLICATE', importId: id });
    expect(state.formError).toMatch(/già stato caricato/);
    expect(state.results?.[0]?.href).toBe(`/banca/caricamenti/${id}`);
    expect(state.results).toHaveLength(1);
  });

  it('stesso file e stesso profilo: «già caricato con questo profilo», rimandi al caricamento e al profilo (puntata 57, prompt 5)', () => {
    const id = '66666666-7777-4888-9999-000000000000';
    const accountId = '11111111-2222-4333-8444-555555555555';
    const state = uploadErrorState(409, { code: 'BANK_STATEMENT_DUPLICATE', reason: 'SAME_PROFILE', importId: id, profileVersion: 3, accountId, format: 'xlsx' });
    expect(state.formError).toBe(
      'Questo file è già stato caricato con questo profilo di lettura (versione 3): i suoi movimenti ci sono già. Non si è caricato nulla. ' +
        'Lo stesso file si carica di nuovo solo dopo aver cambiato il profilo.',
    );
    expect(state.results?.map((row) => row.href)).toEqual([`/banca/caricamenti/${id}`, `/banca/conti/${accountId}/profilo?formato=xlsx`]);
    // valori ostili: nessun collegamento né numero inventato
    const hostile = uploadErrorState(409, { code: 'BANK_STATEMENT_DUPLICATE', reason: 'SAME_PROFILE', profileVersion: '3<b>', accountId: '../x', format: 'xlsm' });
    expect(hostile.formError).toContain('con questo profilo di lettura: i suoi');
    expect(hostile.results).toBeUndefined();
  });

  it('stesso file su un altro conto; motivo sconosciuto ⇒ il messaggio di sempre', () => {
    expect(uploadErrorState(409, { code: 'BANK_STATEMENT_DUPLICATE', reason: 'OTHER_ACCOUNT' }).formError).toMatch(/su un altro conto/);
    expect(uploadErrorState(409, { code: 'BANK_STATEMENT_DUPLICATE', reason: 'ALTRO' }).formError).toBe(
      'Questo file è già stato caricato: i suoi movimenti ci sono già. Non si è caricato nulla.',
    );
  });

  it('troppo grande e tipo sbagliato', () => {
    expect(uploadErrorState(413, {}).formError).toMatch(/MB/);
    expect(uploadErrorState(415, {}).formError).toMatch(/XML/);
  });
});

describe('controllo prima dell’invio', () => {
  it('nessun file, file vuoto, file troppo grande', () => {
    expect(uploadPrecheck(null)?.fieldErrors.file).toMatch(/Scegli/);
    expect(uploadPrecheck({ size: 0, name: 'a.xml' })?.fieldErrors.file).toMatch(/vuoto/);
    expect(uploadPrecheck({ size: 50 * 1024 * 1024, name: 'a.xml' })?.fieldErrors.file).toMatch(/MB/);
    expect(uploadPrecheck({ size: 1000, name: 'a.xml' })).toBeNull();
  });
});

describe('esito di un caricamento riuscito', () => {
  const imported = {
    id: '66666666-7777-4888-9999-000000000000',
    accountId: '11111111-2222-4333-8444-555555555555',
    accountName: 'Conto principale',
    accountKind: 'bank' as const,
    ibanMasked: 'IT60 •••• 3456',
    fileName: 'ottobre.xml',
    fileSha256: 'a'.repeat(64),
    statementIndex: 0,
    statementCount: 1,
    format: 'camt053' as const,
    profileId: null,
    profileVersion: null,
    declaredBalances: null,
    camtVersion: '001.02',
    messageId: null,
    statementRef: null,
    periodFrom: '2026-10-01',
    periodTo: '2026-10-31',
    openingBalance: '10.00',
    closingBalance: '-5.00',
    entriesRead: 3,
    entriesNew: 1,
    entriesExisting: 2,
    entriesEnriched: 0,
    pendingSkipped: 1,
    skipped: { reasons: {}, statuses: {} },
    uploadedAt: '2026-11-02T09:00:00.000Z',
    previousImport: null,
  };
  const response: BankStatementUploadResponse = {
    fileSha256: 'a'.repeat(64),
    fileName: 'ottobre.xml',
    imports: [imported],
    totals: { entriesRead: 3, entriesNew: 1, entriesExisting: 2, entriesEnriched: 0, pendingSkipped: 1 },
    skipped: { reasons: {}, statuses: {} },
  };

  it('nuovi e già presenti detti in parole, rimando al caricamento', () => {
    const state = uploadSuccessState(response);
    expect(state.status).toBe('success');
    expect(state.message).toBe('Caricato «ottobre.xml»: 1 movimento nuovo, 2 già presenti non ripetuti.');
    expect(state.results?.[0]?.text).toMatch(/1 non contabilizzato saltato/);
    expect(state.results?.[0]?.text).toMatch(/5,00.* a debito/);
    expect(state.results?.[0]?.href).toBe(`/banca/caricamenti/${imported.id}`);
  });

  it('nessun movimento nuovo', () => {
    const state = uploadSuccessState({ ...response, totals: { ...response.totals, entriesNew: 0, entriesExisting: 3 } });
    expect(state.message).toBe('Caricato «ottobre.xml»: nessun movimento nuovo, 3 erano già presenti.');
  });

  it('movimenti già presenti arricchiti con i dettagli dell’operazione', () => {
    const state = uploadSuccessState({
      ...response,
      imports: [{ ...imported, entriesEnriched: 2 }],
      totals: { ...response.totals, entriesNew: 0, entriesExisting: 3, entriesEnriched: 2 },
    });
    expect(state.message).toBe(
      'Caricato «ottobre.xml»: nessun movimento nuovo, 3 erano già presenti. 2 movimenti già presenti hanno ricevuto i dettagli dell’operazione.',
    );
    expect(state.results?.[0]?.text).toMatch(/2 arricchiti con i dettagli dell’operazione/);
    expect(uploadSuccessState({ ...response, totals: { ...response.totals, entriesEnriched: 1 } }).message).toMatch(
      /1 movimento già presente ha ricevuto i dettagli/,
    );
  });

  it('stesso file di un caricamento precedente, letto con il profilo nuovo: detto con il rimando (puntata 57, prompt 5)', () => {
    const previousId = '77777777-7777-4888-9999-000000000000';
    const reread = {
      ...imported,
      format: 'xlsx' as const,
      camtVersion: null,
      profileId: '88888888-7777-4888-9999-000000000000',
      profileVersion: 3,
      previousImport: { id: previousId, uploadedAt: '2026-11-01T09:00:00.000Z', profileVersion: 2 },
    };
    expect(previousImportText(reread)).toBe('Stesso file di un caricamento precedente, letto con il profilo versione 3 (quello di prima con la versione 2).');
    expect(previousImportText(imported)).toBeNull();
    const state = uploadSuccessState({ ...response, imports: [reread] });
    const row = state.results?.find((item) => item.key === `${imported.id}-prima`);
    expect(row).toMatchObject({ tone: 'info', href: `/banca/caricamenti/${previousId}` });
    expect(row?.text).toContain('letto con il profilo versione 3');
    expect(uploadSuccessState(response).results).toHaveLength(1);
  });
});

describe('testo troppo lungo (puntata 57, prompt 4)', () => {
  it('riferimento oltre il tetto: riga, colonna, lunghezza e invito a usare i dettagli', () => {
    const text = statementErrorText('ROW_TEXT_TOO_LONG', { row: 4, column: 'C', field: 'reference', max: 140, length: 244 });
    expect(text).toContain('riga 4');
    expect(text).toContain('(riferimento)');
    expect(text).toContain('244 caratteri, al più 140');
    expect(text).toContain('«Dettagli dell’operazione»');
  });

  it('dettagli oltre il tetto: nessun invito a spostarli', () => {
    const text = statementErrorText('ROW_TEXT_TOO_LONG', { row: 2, column: 'D', field: 'details', max: 2000, length: 2001 });
    expect(text).toContain('(dettagli dell’operazione)');
    expect(text).not.toContain('«Dettagli dell’operazione»');
  });
});

describe('IBAN a gruppi di quattro', () => {
  it('spazi tolti e rimessi', () => {
    expect(groupIban('IT60X0542811101000000123456')).toBe('IT60 X054 2811 1010 0000 0123 456');
    expect(groupIban('IT60 X054 2811101000000123456')).toBe('IT60 X054 2811 1010 0000 0123 456');
  });
});

describe('formato e saldi di un caricamento', () => {
  it('CAMT.053 con la versione, CSV con il profilo', () => {
    expect(importFormatText({ format: 'camt053', camtVersion: '001.02', profileVersion: null })).toBe('CAMT.053 versione 001.02');
    expect(importFormatText({ format: 'csv', camtVersion: null, profileVersion: 3 })).toMatch(/profilo di lettura versione 3/);
  });

  it('da dove viene il saldo', () => {
    expect(balanceSourceText({ format: 'camt053', declaredBalances: null }, 'opening')).toBeNull();
    expect(balanceSourceText({ format: 'csv', declaredBalances: null }, 'closing')).toMatch(/Non scritto/);
    expect(balanceSourceText({ format: 'xlsx', declaredBalances: 'both' }, 'opening')).toMatch(/Scritto da te/);
    expect(balanceSourceText({ format: 'csv', declaredBalances: 'closing' }, 'opening')).toMatch(/Ricavato dal saldo finale/);
    expect(balanceSourceText({ format: 'csv', declaredBalances: 'opening' }, 'closing')).toMatch(/Ricavato dal saldo iniziale/);
  });
});

describe('conto PayPal e rapporto delle attività (puntata 56)', () => {
  it('conto senza IBAN: il nome e PayPal', () => {
    expect(accountLabel({ name: 'PayPal aziendale', ibanMasked: null })).toBe('PayPal aziendale · PayPal');
    expect(accountLabel({ name: 'Principale', ibanMasked: 'IT60 •••• 3456' })).toBe('Principale · IT60 •••• 3456');
  });

  it('saldo progressivo che non torna: riga, atteso e trovato', () => {
    const text = statementErrorText('RUNNING_BALANCE_MISMATCH', { row: 7, column: 'L', expected: '412.30', found: '398.10' });
    expect(text).toContain('alla riga 7');
    expect(text).toMatch(/412,30/);
    expect(text).toMatch(/398,10/);
  });

  it('righe saltate per motivo, con gli stati non completati', () => {
    expect(skippedText({ reasons: {}, statuses: {} })).toBeNull();
    const text = skippedText({ reasons: { STATUS_NOT_COMPLETED: 2, FOREIGN_CURRENCY_NOT_CONVERTED: 1 }, statuses: { 'In sospeso': 2 } });
    expect(text).toMatch(/^3 righe saltate: /);
    expect(text).toContain('In sospeso: 2');
    expect(text).toContain('senza conversione');
  });

  it('saldi dal saldo progressivo del file', () => {
    expect(balanceSourceText({ format: 'csv', declaredBalances: 'file' }, 'opening')).toMatch(/saldo progressivo/);
    expect(balanceSourceText({ format: 'csv', declaredBalances: 'file' }, 'closing')).toMatch(/ultima riga/);
  });
});
