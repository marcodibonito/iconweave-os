// Estratti conto CAMT.053 costruiti a mano per le prove (puntata 55): mai file bancari veri. Conti e nomi inventati,
// IBAN degli esempi pubblici dello standard.

export interface FixtureEntry {
  /** Importo senza segno, come nel file (`"150.00"`). */
  amount: string;
  indicator?: 'CRDT' | 'DBIT';
  status?: 'BOOK' | 'PDNG' | 'INFO';
  bookingDate?: string;
  valueDate?: string;
  accountServicerRef?: string;
  counterpartyName?: string;
  counterpartyIban?: string;
  /** Righe di `Ustrd`, già scritte in XML (con `&amp;` ecc. se servono). */
  remittance?: string[];
  endToEndId?: string;
  currency?: string;
}

export interface FixtureStatement {
  iban: string;
  id?: string;
  from?: string;
  to?: string;
  opening: string;
  openingIndicator?: 'CRDT' | 'DBIT';
  closing: string;
  closingIndicator?: 'CRDT' | 'DBIT';
  currency?: string;
  entries: FixtureEntry[];
}

export interface FixtureOptions {
  version?: '001.02' | '001.03' | '001.04' | '001.05' | '001.06' | '001.07' | '001.08';
  /** Prefisso dello spazio dei nomi (`ns2` ⇒ `<ns2:Document xmlns:ns2="…">`); assente ⇒ spazio dei nomi predefinito. */
  prefix?: string;
  messageId?: string;
  statements: FixtureStatement[];
}

const status = (version: string, value: string) => (version === '001.08' ? `<Sts><Cd>${value}</Cd></Sts>` : `<Sts>${value}</Sts>`);
const party = (version: string, name: string) => (version === '001.08' ? `<Pty><Nm>${name}</Nm></Pty>` : `<Nm>${name}</Nm>`);

function entryXml(version: string, entry: FixtureEntry): string {
  const indicator = entry.indicator ?? 'CRDT';
  const role = indicator === 'CRDT' ? 'Dbtr' : 'Cdtr';
  const day = entry.bookingDate ?? '2026-10-15';
  const parties = [
    entry.counterpartyName ? `<${role}>${party(version, entry.counterpartyName)}</${role}>` : '',
    entry.counterpartyIban ? `<${role}Acct><Id><IBAN>${entry.counterpartyIban}</IBAN></Id></${role}Acct>` : '',
  ].join('');
  return [
    '<Ntry>',
    `<Amt Ccy="${entry.currency ?? 'EUR'}">${entry.amount}</Amt>`,
    `<CdtDbtInd>${indicator}</CdtDbtInd>`,
    status(version, entry.status ?? 'BOOK'),
    `<BookgDt><Dt>${day}</Dt></BookgDt>`,
    `<ValDt><Dt>${entry.valueDate ?? day}</Dt></ValDt>`,
    entry.accountServicerRef ? `<AcctSvcrRef>${entry.accountServicerRef}</AcctSvcrRef>` : '',
    '<BkTxCd><Domn><Cd>PMNT</Cd><Fmly><Cd>RCDT</Cd><SubFmlyCd>ESCT</SubFmlyCd></Fmly></Domn></BkTxCd>',
    '<NtryDtls><TxDtls>',
    `<Refs><EndToEndId>${entry.endToEndId ?? 'NOTPROVIDED'}</EndToEndId></Refs>`,
    parties ? `<RltdPties>${parties}</RltdPties>` : '',
    entry.remittance ? `<RmtInf>${entry.remittance.map((line) => `<Ustrd>${line}</Ustrd>`).join('')}</RmtInf>` : '',
    '</TxDtls></NtryDtls>',
    '</Ntry>',
  ].join('');
}

function statementXml(version: string, statement: FixtureStatement, index: number): string {
  const ccy = statement.currency ?? 'EUR';
  const from = statement.from ?? '2026-10-01';
  const to = statement.to ?? '2026-10-31';
  return [
    '<Stmt>',
    `<Id>${statement.id ?? `STMT-${index + 1}`}</Id>`,
    `<FrToDt><FrDtTm>${from}T00:00:00</FrDtTm><ToDtTm>${to}T23:59:59</ToDtTm></FrToDt>`,
    `<Acct><Id><IBAN>${statement.iban}</IBAN></Id><Ccy>${ccy}</Ccy></Acct>`,
    `<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${statement.opening}</Amt><CdtDbtInd>${statement.openingIndicator ?? 'CRDT'}</CdtDbtInd><Dt><Dt>${from}</Dt></Dt></Bal>`,
    `<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${statement.closing}</Amt><CdtDbtInd>${statement.closingIndicator ?? 'CRDT'}</CdtDbtInd><Dt><Dt>${to}</Dt></Dt></Bal>`,
    ...statement.entries.map((entry) => entryXml(version, entry)),
    '</Stmt>',
  ].join('');
}

/** Un file CAMT.053 completo, come testo. */
export function camt053Xml(options: FixtureOptions): string {
  const version = options.version ?? '001.02';
  const ns = `urn:iso:std:iso:20022:tech:xsd:camt.053.${version}`;
  const p = options.prefix ? `${options.prefix}:` : '';
  const xmlns = options.prefix ? `xmlns:${options.prefix}="${ns}"` : `xmlns="${ns}"`;
  const body = [
    `<BkToCstmrStmt><GrpHdr><MsgId>${options.messageId ?? 'MSG-PROVA-1'}</MsgId><CreDtTm>2026-11-01T08:00:00</CreDtTm></GrpHdr>`,
    ...options.statements.map((statement, index) => statementXml(version, statement, index)),
    '</BkToCstmrStmt>',
  ].join('');
  const prefixed = p ? body.replace(/<(\/?)([A-Za-z])/g, `<$1${p}$2`) : body;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${p}Document ${xmlns}>${prefixed}</${p}Document>\n`;
}

/** IBAN di prova (esempi pubblici dello standard). */
export const FIXTURE_IBANS = {
  it: 'IT60X0542811101000000123456',
  de: 'DE89370400440532013000',
  nl: 'NL91ABNA0417164300',
} as const;
