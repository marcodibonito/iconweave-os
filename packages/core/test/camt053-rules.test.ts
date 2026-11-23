import { describe, expect, it } from 'vitest';
import {
  amountToCents,
  BANK_DEDUP_KEY_PATTERN,
  BANK_STATEMENT_MAX_ENTRIES,
  bankDedupKeys,
  type BankEntry,
  Camt053Error,
  camt053VersionOf,
  camtAmountToCents,
  centsToAmount,
  cleanBankText,
  decodeXmlText,
  mapCamt053Document,
  type XmlElement,
  type XmlNode,
} from '../src/index.js';

// Estratti conto CAMT.053 (puntata 55): dall'albero letto alla forma conservata. Gli alberi sono costruiti a mano,
// come li produce il lettore di integrations (nomi senza prefisso, attributi `@_…`, testo grezzo); mai dati veri.

const NS = (version: string) => `urn:iso:std:iso:20022:tech:xsd:camt.053.${version}`;
const IBAN = 'IT60X0542811101000000123456';

const amt = (value: string, ccy = 'EUR'): XmlElement => ({ '#text': value, '@_Ccy': ccy });

const balance = (code: string, value: string, indicator = 'CRDT', day = '2026-10-31'): XmlElement => ({
  Tp: { CdOrPrtry: { Cd: code } },
  Amt: amt(value),
  CdtDbtInd: indicator,
  Dt: { Dt: day },
});

interface EntryOptions {
  amount?: string;
  indicator?: 'CRDT' | 'DBIT';
  status?: XmlNode;
  ref?: string;
  ustrd?: string[];
  name?: string;
  partyIban?: string;
  details?: number;
  day?: string;
}

function entry(options: EntryOptions = {}): XmlElement {
  const indicator = options.indicator ?? 'CRDT';
  const party = indicator === 'CRDT' ? 'Dbtr' : 'Cdtr';
  const tx: XmlElement = {
    Refs: { EndToEndId: 'E2E-1', TxId: 'TX-1' },
    RltdPties: {
      ...(options.name ? { [party]: { Nm: options.name } } : {}),
      ...(options.partyIban ? { [`${party}Acct`]: { Id: { IBAN: options.partyIban } } } : {}),
    },
    RmtInf: { Ustrd: options.ustrd ?? ['Pagamento fattura 12'] },
  };
  const details = options.details ?? 1;
  return {
    Amt: amt(options.amount ?? '100.00'),
    CdtDbtInd: indicator,
    Sts: options.status ?? 'BOOK',
    BookgDt: { Dt: options.day ?? '2026-10-15' },
    ValDt: { Dt: options.day ?? '2026-10-15' },
    ...(options.ref ? { AcctSvcrRef: options.ref } : {}),
    BkTxCd: { Domn: { Cd: 'PMNT', Fmly: { Cd: 'RCDT', SubFmlyCd: 'ESCT' } } },
    NtryDtls: { TxDtls: details === 1 ? tx : Array.from({ length: details }, () => tx) },
    AddtlNtryInf: 'Bonifici in lotto',
  };
}

function document(entries: XmlElement[], opening = '1000.00', closing = '1100.00', extra: XmlElement = {}): XmlElement {
  return {
    BkToCstmrStmt: {
      GrpHdr: { MsgId: 'MSG-1' },
      Stmt: {
        Id: 'STMT-1',
        FrToDt: { FrDtTm: '2026-10-01T00:00:00', ToDtTm: '2026-10-31T23:59:59' },
        Acct: { Id: { IBAN }, Ccy: 'EUR' },
        Bal: [balance('OPBD', opening, 'CRDT', '2026-10-01'), balance('CLBD', closing)],
        Ntry: entries,
        ...extra,
      },
    },
  };
}

function rejection(run: () => unknown): Camt053Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Camt053Error) return error;
    throw error;
  }
  throw new Error('nessun rifiuto');
}

describe('versioni', () => {
  it.each(['001.02', '001.03', '001.04', '001.05', '001.06', '001.07', '001.08'])('%s riconosciuta dal namespace', (version) => {
    expect(camt053VersionOf(NS(version))).toBe(version);
    expect(mapCamt053Document(document([entry()]), NS(version)).version).toBe(version);
  });

  it('altre versioni, altri messaggi o nessun namespace ⇒ CAMT_UNSUPPORTED_VERSION', () => {
    for (const ns of [NS('001.01'), NS('001.09'), 'urn:iso:std:iso:20022:tech:xsd:camt.052.001.02', '', null]) {
      expect(rejection(() => mapCamt053Document(document([entry()]), ns)).code).toBe('CAMT_UNSUPPORTED_VERSION');
    }
    expect(camt053VersionOf('__proto__')).toBeNull();
  });
});

describe('estratto', () => {
  it('legge conto, periodo, saldi e movimenti con segno e riferimenti', () => {
    const parsed = mapCamt053Document(
      document(
        [
          entry({ amount: '150.00', ref: 'R-1', name: 'Cliente Prova', partyIban: 'DE89 3704 0044 0532 0130 00' }),
          entry({ amount: '50', indicator: 'DBIT', name: 'Fornitore Prova', ustrd: ['Canone', 'ottobre'] }),
        ],
        '1000.00',
        '1100.00',
      ),
      NS('001.02'),
    );
    expect(parsed.messageId).toBe('MSG-1');
    const [statement] = parsed.statements;
    expect(statement).toMatchObject({
      index: 0,
      statementId: 'STMT-1',
      iban: IBAN,
      currency: 'EUR',
      periodFrom: '2026-10-01',
      periodTo: '2026-10-31',
      openingBalance: '1000.00',
      closingBalance: '1100.00',
      pendingSkipped: 0,
    });
    expect(statement?.entries[0]).toMatchObject({
      position: 0,
      amount: '150.00',
      bookingDate: '2026-10-15',
      valueDate: '2026-10-15',
      counterpartyName: 'Cliente Prova',
      counterpartyIban: 'DE89370400440532013000',
      remittance: 'Pagamento fattura 12',
      accountServicerRef: 'R-1',
      endToEndId: 'E2E-1',
      transactionId: 'TX-1',
      bankTransactionCode: 'PMNT/RCDT/ESCT',
      batchCount: 1,
      reversal: false,
    });
    expect(statement?.entries[1]).toMatchObject({ amount: '-50.00', amountCents: -5000n, counterpartyName: 'Fornitore Prova', remittance: 'Canone ottobre' });
  });

  it('controparte secondo il verso: in uscita il creditore, il debitore no', () => {
    const tree = document([entry({ amount: '10.00', indicator: 'DBIT' })], '10.00', '0.00');
    const tx = ((tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Ntry as XmlElement[];
    ((tx[0]?.NtryDtls as XmlElement).TxDtls as XmlElement).RltdPties = { Dbtr: { Nm: 'Noi' }, Cdtr: { Pty: { Nm: 'Creditore 001.08' } } };
    expect(mapCamt053Document(tree, NS('001.08')).statements[0]?.entries[0]?.counterpartyName).toBe('Creditore 001.08');
  });

  it('periodo dalle date dei saldi se manca FrToDt; PRCD se manca OPBD', () => {
    const tree = document([entry()]);
    const stmt = (tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement;
    delete stmt.FrToDt;
    stmt.Bal = [balance('PRCD', '1000.00', 'CRDT', '2026-09-30'), balance('CLBD', '1100.00', 'CRDT', '2026-10-31')];
    expect(mapCamt053Document(tree, NS('001.02')).statements[0]).toMatchObject({ periodFrom: '2026-09-30', periodTo: '2026-10-31', openingBalance: '1000.00' });
  });

  it('saldo negativo (DBIT) e stato come Cd (001.08)', () => {
    const tree = document([entry({ amount: '300.00', status: { Cd: 'BOOK' } })]);
    const stmt = (tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement;
    stmt.Bal = [balance('OPBD', '200.00', 'DBIT'), balance('CLBD', '100.00')];
    expect(mapCamt053Document(tree, NS('001.08')).statements[0]).toMatchObject({ openingBalance: '-200.00', closingBalance: '100.00' });
  });

  it('i movimenti non contabilizzati si scartano, si contano e non entrano nei saldi', () => {
    const parsed = mapCamt053Document(
      document([entry(), entry({ amount: '999.00', status: 'PDNG' }), entry({ amount: '1.00', status: { Cd: 'INFO' } })]),
      NS('001.04'),
    );
    expect(parsed.statements[0]).toMatchObject({ pendingSkipped: 2 });
    expect(parsed.statements[0]?.entries).toHaveLength(1);
  });

  it('un Ntry aggregato resta un movimento: importo del lotto, senza controparte, causale del Ntry', () => {
    const parsed = mapCamt053Document(document([entry({ details: 3, name: 'Uno dei tre' })]), NS('001.02'));
    expect(parsed.statements[0]?.entries[0]).toMatchObject({
      amount: '100.00',
      batchCount: 3,
      counterpartyName: null,
      remittance: 'Bonifici in lotto',
      endToEndId: null,
    });
  });

  it('IBAN della controparte non valido ⇒ null, il file resta valido', () => {
    const parsed = mapCamt053Document(document([entry({ partyIban: 'IT00XXXX' })]), NS('001.02'));
    expect(parsed.statements[0]?.entries[0]?.counterpartyIban).toBeNull();
  });

  it('NOTPROVIDED non è un riferimento', () => {
    const tree = document([entry()]);
    const ntry = (((tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Ntry as XmlElement[])[0] as XmlElement;
    ((ntry.NtryDtls as XmlElement).TxDtls as XmlElement).Refs = { EndToEndId: 'NOTPROVIDED' };
    expect(mapCamt053Document(tree, NS('001.02')).statements[0]?.entries[0]?.endToEndId).toBeNull();
  });

  it('causale con markup resta testo, lunga si tronca con «…»', () => {
    const parsed = mapCamt053Document(document([entry({ ustrd: ['<script>alert(1)</script>', 'x'.repeat(3000)] })]), NS('001.02'));
    const remittance = parsed.statements[0]?.entries[0]?.remittance ?? '';
    expect(remittance.startsWith('<script>alert(1)</script> x')).toBe(true);
    expect(Array.from(remittance)).toHaveLength(2000);
    expect(remittance.endsWith('…')).toBe(true);
  });
});

describe('controlli', () => {
  it('saldi che non tornano ⇒ CAMT_BALANCE_MISMATCH con i tre valori', () => {
    const error = rejection(() => mapCamt053Document(document([entry({ amount: '100.01' })]), NS('001.02')));
    expect(error.code).toBe('CAMT_BALANCE_MISMATCH');
    expect(error.details).toEqual({
      statement: 1,
      openingBalance: '1000.00',
      movementsTotal: '100.01',
      closingBalance: '1100.00',
      expectedClosing: '1100.01',
    });
  });

  it('valuta diversa da EUR ⇒ CAMT_CURRENCY_UNSUPPORTED (conto, saldo, movimento)', () => {
    const account = document([entry()]);
    (((account.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Acct as XmlElement).Ccy = 'CHF';
    expect(rejection(() => mapCamt053Document(account, NS('001.02'))).code).toBe('CAMT_CURRENCY_UNSUPPORTED');
    const movement = document([{ ...entry(), Amt: amt('100.00', 'USD') }]);
    expect(rejection(() => mapCamt053Document(movement, NS('001.02'))).details).toMatchObject({ currency: 'USD', entry: 1 });
  });

  it('saldo mancante ⇒ CAMT_BALANCE_MISSING', () => {
    const tree = document([entry()]);
    ((tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Bal = [balance('OPBD', '1000.00')];
    expect(rejection(() => mapCamt053Document(tree, NS('001.02'))).code).toBe('CAMT_BALANCE_MISSING');
  });

  it('campi mancanti: IBAN, data contabile, importo, verso', () => {
    const noIban = document([entry()]);
    ((noIban.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Acct = { Id: { Othr: { Id: '123' } } };
    expect(rejection(() => mapCamt053Document(noIban, NS('001.02'))).details).toMatchObject({ field: 'Acct/Id/IBAN' });
    const noDate = { ...entry() };
    delete noDate.BookgDt;
    expect(rejection(() => mapCamt053Document(document([noDate]), NS('001.02'))).details).toMatchObject({ field: 'Ntry/BookgDt', entry: 1 });
    const noIndicator = { ...entry() };
    delete noIndicator.CdtDbtInd;
    expect(rejection(() => mapCamt053Document(document([noIndicator]), NS('001.02'))).code).toBe('CAMT_FIELD_MISSING');
  });

  it('IBAN del conto non valido ⇒ CAMT_IBAN_INVALID con l\'IBAN mascherato', () => {
    const tree = document([entry()]);
    ((tree.BkToCstmrStmt as XmlElement).Stmt as XmlElement).Acct = { Id: { IBAN: 'IT61X0542811101000000123456' } };
    const error = rejection(() => mapCamt053Document(tree, NS('001.02')));
    expect(error.code).toBe('CAMT_IBAN_INVALID');
    expect(error.details.iban).toBe('IT61 •••• •••• 3456');
  });

  it('importi con molte cifre: oltre 12 intere o decimali oltre il centesimo ⇒ CAMT_FIELD_INVALID', () => {
    for (const value of ['1234567890123.00', '10.001', '-5.00', '1e3', '']) {
      const error = rejection(() => mapCamt053Document(document([entry({ amount: value })]), NS('001.02')));
      expect(['CAMT_FIELD_INVALID', 'CAMT_FIELD_MISSING'], value).toContain(error.code);
    }
    const big = mapCamt053Document(document([entry({ amount: '999999999999.99' })], '0.00', '999999999999.99'), NS('001.02'));
    expect(big.statements[0]?.entries[0]?.amount).toBe('999999999999.99');
    expect(mapCamt053Document(document([entry({ amount: '100.00000' })]), NS('001.02')).statements[0]?.entries[0]?.amount).toBe('100.00');
  });

  it('importo zero e data impossibile ⇒ CAMT_FIELD_INVALID', () => {
    expect(rejection(() => mapCamt053Document(document([entry({ amount: '0.00' })], '1000.00', '1000.00'), NS('001.02'))).code).toBe('CAMT_FIELD_INVALID');
    expect(rejection(() => mapCamt053Document(document([entry({ day: '2026-02-30' })]), NS('001.02'))).code).toBe('CAMT_FIELD_INVALID');
  });

  it('nessun Stmt ⇒ CAMT_NO_STATEMENT; troppi movimenti ⇒ CAMT_TOO_MANY_ENTRIES', () => {
    expect(rejection(() => mapCamt053Document({ BkToCstmrStmt: { GrpHdr: { MsgId: 'x' } } }, NS('001.02'))).code).toBe('CAMT_NO_STATEMENT');
    const many = Array.from({ length: BANK_STATEMENT_MAX_ENTRIES + 1 }, () => ({ Sts: 'PDNG' }) as XmlElement);
    expect(rejection(() => mapCamt053Document(document(many), NS('001.02'))).code).toBe('CAMT_TOO_MANY_ENTRIES');
  });

  it('più estratti nello stesso file', () => {
    const one = (document([entry()]).BkToCstmrStmt as XmlElement).Stmt as XmlElement;
    const two = { ...one, Id: 'STMT-2', Acct: { Id: { IBAN: 'DE89370400440532013000' } } };
    const parsed = mapCamt053Document({ BkToCstmrStmt: { Stmt: [one, two] } }, NS('001.02'));
    expect(parsed.statements.map((s) => [s.index, s.iban])).toEqual([
      [0, IBAN],
      [1, 'DE89370400440532013000'],
    ]);
  });
});

describe('testo e importi', () => {
  it('decodifica solo le entità predefinite e i riferimenti numerici', () => {
    expect(decodeXmlText('A &amp; B &lt;b&gt; &quot;x&quot; &apos;y&apos; &#233; &#xE8;')).toBe('A & B <b> "x" \'y\' é è');
  });

  it('entità non predefinite o caratteri non ammessi ⇒ CAMT_MALFORMED', () => {
    for (const raw of ['&lol;', '&xxe;', '&#0;', '&#x1;', '&#xD800;']) {
      expect(rejection(() => decodeXmlText(raw)).code, raw).toBe('CAMT_MALFORMED');
    }
  });

  it('importi in centesimi esatti', () => {
    expect(camtAmountToCents('0.10')).toBe(10n);
    expect(camtAmountToCents('000123.4')).toBe(12340n);
    expect(camtAmountToCents('1.005')).toBeNull();
    expect(centsToAmount(-5n)).toBe('-0.05');
    expect(centsToAmount(123456789012345n)).toBe('1234567890123.45');
    expect(amountToCents('-12.5')).toBe(-1250n);
    // 0.1 + 0.2 in virgola mobile non fa 0.3; in centesimi sì
    expect(centsToAmount((camtAmountToCents('0.10') ?? 0n) + (camtAmountToCents('0.20') ?? 0n))).toBe('0.30');
  });

  it('pulizia del testo: spazi, a capo e caratteri di controllo', () => {
    expect(cleanBankText('  riga uno\n\n riga\tdue\u0007 ', 100)).toBe('riga uno riga due');
    expect(cleanBankText('   ', 10)).toBeNull();
  });
});

describe('deduplica', () => {
  const statementWith = (entries: BankEntry[]) => [
    { index: 0, statementId: null, iban: IBAN, currency: 'EUR' as const, periodFrom: '2026-10-01', periodTo: '2026-10-31', openingBalance: '0.00', closingBalance: '0.00', entries, pendingSkipped: 0 },
  ];
  const base = mapCamt053Document(document([entry()], '1000.00', '1100.00'), NS('001.02')).statements[0]?.entries[0] as BankEntry;

  it('con AcctSvcrRef la chiave è il riferimento', () => {
    expect(bankDedupKeys(statementWith([{ ...base, accountServicerRef: 'ABC-123' }]))).toEqual([['svcr:ABC-123']]);
  });

  it('senza riferimento un\'impronta SHA-256 stabile, che cambia col contenuto', () => {
    const [[first]] = bankDedupKeys(statementWith([base])) as [[string]];
    const [[again]] = bankDedupKeys(statementWith([{ ...base }])) as [[string]];
    const [[other]] = bankDedupKeys(statementWith([{ ...base, remittance: 'Altra causale' }])) as [[string]];
    expect(first).toMatch(/^hash:[0-9a-f]{64}$/);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(BANK_DEDUP_KEY_PATTERN.test(first)).toBe(true);
  });

  it('movimenti identici nello stesso file restano distinti con l\'ordinale; la posizione non conta', () => {
    const keys = bankDedupKeys(statementWith([base, { ...base, position: 1 }, { ...base, position: 2 }]))[0] as string[];
    expect(new Set(keys).size).toBe(3);
    const [single] = bankDedupKeys(statementWith([{ ...base, position: 7 }]))[0] as string[];
    expect(single).toBe(keys[0]);
  });

  it('un riferimento ripetuto nello stesso file vale come assente', () => {
    const keys = bankDedupKeys(statementWith([{ ...base, accountServicerRef: 'DUP' }, { ...base, accountServicerRef: 'DUP', remittance: 'b' }]))[0] as string[];
    expect(keys.every((key) => key.startsWith('hash:'))).toBe(true);
    expect(new Set(keys).size).toBe(2);
  });

  it('stesso riferimento su due conti diversi: chiavi uguali, ma l\'unicità è per conto', () => {
    const two = [...statementWith([{ ...base, accountServicerRef: 'R' }]), { ...statementWith([{ ...base, accountServicerRef: 'R' }])[0]!, index: 1, iban: 'DE89370400440532013000' }];
    expect(bankDedupKeys(two)).toEqual([['svcr:R'], ['svcr:R']]);
  });
});
