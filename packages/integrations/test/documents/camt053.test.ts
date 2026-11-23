import { BANK_STATEMENT_MAX_BYTES as CORE_MAX_BYTES, BANK_STATEMENT_MAX_ENTRIES as CORE_MAX_ENTRIES, CAMT_ERROR_CODES } from '@iconweave/core';
import { BANK_STATEMENT_ERROR_REASONS, BANK_STATEMENT_MAX_BYTES, BANK_STATEMENT_MAX_ENTRIES } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { readCamt053 } from '../../src/index.js';
import { camt053Xml, FIXTURE_IBANS } from '../../src/testing/index.js';

// Lettura dei file CAMT.053 (puntata 55): versioni, prefissi, entità, DTD vietata, «billion laughs», XML malformato,
// codifica, tetti. File costruiti a mano, mai dati veri.

const bytes = (text: string) => new TextEncoder().encode(text);
const show = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? item.toString() : item));

const simple = (version: Parameters<typeof camt053Xml>[0]['version'] = '001.02', prefix?: string) =>
  camt053Xml({
    version,
    ...(prefix ? { prefix } : {}),
    statements: [
      {
        iban: FIXTURE_IBANS.it,
        opening: '1000.00',
        closing: '1049.50',
        entries: [
          { amount: '150.00', accountServicerRef: 'R-1', counterpartyName: 'Cliente Prova &amp; Figli', remittance: ['Saldo fattura 7'] },
          { amount: '100.50', indicator: 'DBIT', counterpartyName: 'Fornitore Prova', counterpartyIban: FIXTURE_IBANS.de },
          { amount: '5.00', status: 'PDNG' },
        ],
      },
    ],
  });

function expectFailure(text: string | Uint8Array, code: string) {
  const result = readCamt053(typeof text === 'string' ? bytes(text) : text);
  expect(result.ok, show(result)).toBe(false);
  if (!result.ok) expect(result.error.code).toBe(code);
  return result;
}

describe('versioni e spazi dei nomi', () => {
  it.each(['001.02', '001.03', '001.04', '001.05', '001.06', '001.07', '001.08'] as const)('%s', (version) => {
    const result = readCamt053(bytes(simple(version)));
    expect(result.ok, show(result)).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(version);
    const [statement] = result.document.statements;
    expect(statement).toMatchObject({ iban: FIXTURE_IBANS.it, openingBalance: '1000.00', closingBalance: '1049.50', pendingSkipped: 1 });
    expect(statement?.entries.map((entry) => entry.amount)).toEqual(['150.00', '-100.50']);
    expect(statement?.entries[0]?.counterpartyName).toBe('Cliente Prova & Figli');
    expect(statement?.entries[1]).toMatchObject({ counterpartyName: 'Fornitore Prova', counterpartyIban: FIXTURE_IBANS.de, endToEndId: null });
  });

  it('con un prefisso dello spazio dei nomi', () => {
    const result = readCamt053(bytes(simple('001.05', 'ns2')));
    expect(result.ok && result.document.version).toBe('001.05');
  });

  it('un altro messaggio ISO 20022 (camt.052) ⇒ CAMT_UNSUPPORTED_VERSION', () => {
    expectFailure(simple().replace('camt.053.001.02', 'camt.052.001.02'), 'CAMT_UNSUPPORTED_VERSION');
    expectFailure('<?xml version="1.0"?><Fattura><Numero>1</Numero></Fattura>', 'CAMT_UNSUPPORTED_VERSION');
  });

  it('BOM in testa ammesso', () => {
    expect(readCamt053(bytes(`﻿${simple()}`)).ok).toBe(true);
  });
});

describe('sicurezza del file', () => {
  it('entità esterna (XXE) ⇒ CAMT_DTD_FORBIDDEN prima di leggere', () => {
    const xxe = simple().replace(
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE Document [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>',
    ).replace('Saldo fattura 7', '&xxe;');
    expectFailure(xxe, 'CAMT_DTD_FORBIDDEN');
  });

  it('«billion laughs» ⇒ CAMT_DTD_FORBIDDEN', () => {
    const lol = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE lolz [',
      '<!ENTITY lol "lol">',
      ...Array.from({ length: 9 }, (_, i) => `<!ENTITY lol${i + 1} "${`&lol${i === 0 ? '' : i};`.repeat(10)}">`),
      ']>',
      '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><X>&lol9;</X></Document>',
    ].join('\n');
    expectFailure(lol, 'CAMT_DTD_FORBIDDEN');
  });

  it('DOCTYPE in minuscolo o ENTITY da sola ⇒ rifiutati', () => {
    expectFailure(simple().replace('<Document', '<!doctype Document><Document'), 'CAMT_DTD_FORBIDDEN');
    expectFailure(simple().replace('<BkToCstmrStmt>', '<!ENTITY a "b"><BkToCstmrStmt>'), 'CAMT_DTD_FORBIDDEN');
  });

  it('entità non dichiarata ⇒ CAMT_MALFORMED, mai espansa', () => {
    expectFailure(simple().replace('Saldo fattura 7', 'Saldo &nbsp; fattura'), 'CAMT_MALFORMED');
  });

  it('causale con markup codificato resta testo', () => {
    const text = simple().replace('Saldo fattura 7', '&lt;script&gt;alert(1)&lt;/script&gt; &#x3C;b&#x3E;');
    const result = readCamt053(bytes(text));
    expect(result.ok && result.document.statements[0]?.entries[0]?.remittance).toBe('<script>alert(1)</script> <b>');
  });

  it('markup vero nella causale (elementi annidati) non diventa testo', () => {
    const text = simple().replace('Saldo fattura 7', 'Prima <b>grassetto</b>');
    const result = readCamt053(bytes(text));
    expect(result.ok).toBe(true);
    // l'elemento non è testo semplice: la riga della causale si ignora
    expect(result.ok && result.document.statements[0]?.entries[0]?.remittance).not.toContain('<b>');
  });

  it('XML malformato ⇒ CAMT_MALFORMED', () => {
    expectFailure(simple().replace('</Stmt>', ''), 'CAMT_MALFORMED');
    expectFailure('<Document xmlns="x"><a></b></Document>', 'CAMT_MALFORMED');
    expectFailure('non è xml', 'CAMT_MALFORMED');
  });

  it('elemento chiamato __proto__ non tocca i prototipi', () => {
    const text = simple().replace('<GrpHdr>', '<GrpHdr><__proto__><polluted>sì</polluted></__proto__>');
    const result = readCamt053(bytes(text));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(['CAMT_MALFORMED', undefined]).toContain(result.ok ? undefined : result.error.code);
  });

  it('codifica: UTF-8 non valido o dichiarata un\'altra ⇒ CAMT_ENCODING', () => {
    expectFailure(new Uint8Array([0x3c, 0x61, 0xff, 0xfe, 0x3e]), 'CAMT_ENCODING');
    expectFailure(simple().replace('encoding="UTF-8"', 'encoding="ISO-8859-1"'), 'CAMT_ENCODING');
  });

  it('file vuoto e oltre il tetto ⇒ rifiutati senza leggerli', () => {
    expectFailure(new Uint8Array(0), 'CAMT_EMPTY');
    const big = expectFailure(new Uint8Array(BANK_STATEMENT_MAX_BYTES + 1), 'CAMT_TOO_LARGE');
    expect(big.ok === false && big.error.details).toMatchObject({ max: BANK_STATEMENT_MAX_BYTES });
  });
});

describe('contenuto', () => {
  it('saldi che non tornano ⇒ CAMT_BALANCE_MISMATCH con i valori', () => {
    const result = expectFailure(simple().replace('1049.50', '1049.51'), 'CAMT_BALANCE_MISMATCH');
    expect(result.ok === false && result.error.details).toMatchObject({ openingBalance: '1000.00', movementsTotal: '49.50', closingBalance: '1049.51' });
  });

  it('valuta diversa da EUR ⇒ CAMT_CURRENCY_UNSUPPORTED', () => {
    const usd = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '0.00', currency: 'USD', entries: [] }] });
    expectFailure(usd, 'CAMT_CURRENCY_UNSUPPORTED');
  });

  it('importi con molte cifre', () => {
    const ok = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '999999999999.99', entries: [{ amount: '999999999999.99' }] }] });
    const result = readCamt053(bytes(ok));
    expect(result.ok && result.document.statements[0]?.entries[0]?.amount).toBe('999999999999.99');
    const tooBig = camt053Xml({ statements: [{ iban: FIXTURE_IBANS.it, opening: '0.00', closing: '1000000000000.00', entries: [{ amount: '1000000000000.00' }] }] });
    expectFailure(tooBig, 'CAMT_FIELD_INVALID');
  });

  it('più estratti nello stesso file', () => {
    const two = camt053Xml({
      statements: [
        { iban: FIXTURE_IBANS.it, opening: '0.00', closing: '10.00', entries: [{ amount: '10.00' }] },
        { iban: FIXTURE_IBANS.nl, opening: '5.00', closing: '0.00', entries: [{ amount: '5.00', indicator: 'DBIT' }] },
      ],
    });
    const result = readCamt053(bytes(two));
    expect(result.ok && result.document.statements.map((s) => s.iban)).toEqual([FIXTURE_IBANS.it, FIXTURE_IBANS.nl]);
  });
});

describe('copie delle costanti nei contratti', () => {
  it('tetti e codici uguali a quelli di core', () => {
    expect(BANK_STATEMENT_MAX_BYTES).toBe(CORE_MAX_BYTES);
    expect(BANK_STATEMENT_MAX_ENTRIES).toBe(CORE_MAX_ENTRIES);
    // i motivi dei file CSV ed Excel (puntata 56) vengono dopo quelli del CAMT.053: la loro copia la controlla bank-files.test.ts
    expect([...BANK_STATEMENT_ERROR_REASONS].slice(0, CAMT_ERROR_CODES.length)).toEqual([...CAMT_ERROR_CODES]);
  });
});
