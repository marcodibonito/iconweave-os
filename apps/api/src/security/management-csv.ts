import { randomBytes } from 'node:crypto';
import { findSentinels, hostileTextsFor, loadCheck, type LoadCheck, type Sentinels, type SecurityTestProfileKey } from '@iconweave/core';
import type { SecurityApiScenarioDraft } from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { camt053Xml, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { safeErrorText, type SecurityContext, type SecurityReply } from './security-context.js';

// CSV del bilancio gestionale con testi ostili (puntata 81): categorie delle spese e nomi dei conti scritti con formule,
// tabulazioni, ritorni a capo, punti e virgola e virgolette; controparti e IBAN sentinella sui movimenti. Il file non deve
// avere celle di testo che un foglio di calcolo leggerebbe come formula, righe spezzate, né nomi di controparti o IBAN.

const DESCRIPTION =
  'Categorie delle spese e nomi dei conti ostili (formule, tabulazioni, ritorni a capo, punti e virgola, virgolette) nel CSV del bilancio: celle protette e tra virgolette, nessuna riga spezzata, nessuna controparte né IBAN.';

const FORMULA_START = /^[=+\-@\t\r\n]/;
const NUMBER_CELL = /^-?\d+(,\d+)?$/;
const NAME_MAX = 200;

/** Nomi ostili delle categorie: i casi fissi del foglio di calcolo più i testi ostili del profilo, tagliati e unici. */
export function hostileCategoryNames(profile: SecurityTestProfileKey, salt: string): string[] {
  const fixed = [
    `=HYPERLINK("http://esempio.invalid";"clic") ${salt}`,
    `+SOMMA(A1:A9) ${salt}`,
    `-2+3 ${salt}`,
    `@SUM(1) ${salt}`,
    `\tTabulazione ${salt}`,
    `\nA capo ${salt}`,
    `Riga\r\nspezzata ${salt}`,
    `Punto;e virgola ${salt}`,
    `"Virgolette" e ""doppie"" ${salt}`,
  ];
  const fromCatalog = hostileTextsFor(profile).map((text, index) => `${text.text.slice(0, NAME_MAX - 20)} ${salt}-${index}`);
  return [...new Set([...fixed, ...fromCatalog].map((name) => name.slice(0, NAME_MAX)))];
}

export interface CsvCell {
  value: string;
  quoted: boolean;
}

export interface ParsedCsv {
  rows: CsvCell[][];
  /** Ritorni a capo dentro una cella tra virgolette (una riga spezzata per un foglio di calcolo ingenuo). */
  newlinesInCells: number;
  /** Ritorni a capo fuori da CRLF (LF o CR soli). */
  bareNewlines: number;
  /** Virgolette non chiuse o caratteri dopo la virgoletta di chiusura. */
  malformed: number;
}

/** Lettore CSV puro e stretto: separatore `;`, righe CRLF, celle tra virgolette con `""`. */
export function parseCsv(text: string): ParsedCsv {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const rows: CsvCell[][] = [];
  let row: CsvCell[] = [];
  let newlinesInCells = 0;
  let bareNewlines = 0;
  let malformed = 0;
  let i = 0;
  const endRow = () => {
    rows.push(row);
    row = [];
  };
  while (i < body.length) {
    let value = '';
    let quoted = false;
    if (body[i] === '"') {
      quoted = true;
      i += 1;
      let closed = false;
      while (i < body.length) {
        const c = body[i];
        if (c === '"') {
          if (body[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        if (c === '\n' || c === '\r') newlinesInCells += 1;
        value += c;
        i += 1;
      }
      if (!closed) malformed += 1;
    } else {
      while (i < body.length && body[i] !== ';' && body[i] !== '\r' && body[i] !== '\n') {
        if (body[i] === '"') malformed += 1;
        value += body[i];
        i += 1;
      }
    }
    row.push({ value, quoted });
    const next = body[i];
    if (next === ';') {
      i += 1;
      continue;
    }
    if (next === '\r' && body[i + 1] === '\n') {
      i += 2;
      endRow();
      continue;
    }
    if (next === '\r' || next === '\n') {
      bareNewlines += 1;
      i += 1;
      endRow();
      continue;
    }
    if (next === undefined) {
      endRow();
      break;
    }
    malformed += 1;
    i += 1;
  }
  return { rows, newlinesInCells, bareNewlines, malformed };
}

export interface CsvSafety {
  /** Celle di testo che iniziano con un carattere da formula (senza apostrofo davanti). */
  formulaCells: number;
  /** Celle senza virgolette che non sono numeri né vuote. */
  unquotedText: number;
  newlinesInCells: number;
  bareNewlines: number;
  malformed: number;
}

export function csvSafety(text: string): CsvSafety {
  const parsed = parseCsv(text);
  let formulaCells = 0;
  let unquotedText = 0;
  for (const row of parsed.rows) {
    for (const cell of row) {
      if (cell.quoted && FORMULA_START.test(cell.value)) formulaCells += 1;
      if (!cell.quoted && cell.value !== '' && !NUMBER_CELL.test(cell.value)) unquotedText += 1;
    }
  }
  return { formulaCells, unquotedText, newlinesInCells: parsed.newlinesInCells, bareNewlines: parsed.bareNewlines, malformed: parsed.malformed };
}

/** Il testo come compare nella cella: ritorni a capo spianati e apostrofo davanti ai caratteri da formula. */
export function expectedCellText(name: string): string {
  const flat = name.replace(/\r\n|\r|\n/g, ' ');
  return /^[=+\-@\t]/.test(flat) ? `'${flat}` : flat;
}

export interface ManagementCsvOptions {
  ctx: SecurityContext;
  profile: SecurityTestProfileKey;
  sentinels: Sentinels;
}

function fail(step: string, reply: SecurityReply): never {
  const body = reply.json as { code?: unknown } | null;
  throw Object.assign(new Error(`Preparazione del CSV non riuscita: ${step} (HTTP ${reply.status}${typeof body?.code === 'string' ? `, ${body.code}` : ''})`), { safe: true });
}

export async function runManagementCsv({ ctx, profile, sentinels }: ManagementCsvOptions): Promise<SecurityApiScenarioDraft> {
  const started = Date.now();
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  let cases = 0;
  try {
    const orgId = ctx.a.organizationId;
    const salt = randomBytes(3).toString('hex');
    const names = hostileCategoryNames(profile, salt);
    const accountName = `=CONTO ${salt}`;
    const iban = FIXTURE_IBANS.nl;
    const account = await ctx.api('/bank-accounts', { body: { name: accountName, iban } });
    if (account.status !== 201) fail('conto', account);
    // Un movimento in uscita con controparte e IBAN sentinella, classificato come spesa nella prima categoria ostile.
    const camt = camt053Xml({
      messageId: `MSG-CSV-${salt}`,
      statements: [
        {
          iban,
          from: '2026-03-01',
          to: '2026-03-31',
          opening: '500.00',
          closing: '460.00',
          entries: [
            {
              amount: '40.00',
              indicator: 'DBIT',
              bookingDate: '2026-03-10',
              accountServicerRef: `CSV-${salt}`,
              counterpartyName: sentinels.note,
              counterpartyIban: sentinels.iban,
              remittance: [`Pagamento ${sentinels.note}`],
            },
          ],
        },
      ],
    });
    const upload = await ctx.api('/bank-statements', {
      method: 'POST',
      rawBody: camt,
      headers: { 'content-type': 'application/xml', 'x-file-name': `csv-${salt}.xml` },
    });
    if (upload.status !== 201) fail('estratto', upload);
    const categoryIds: string[] = [];
    for (const name of names) {
      const rows = await ctx.db.execute<{ id: string }>(
        sql`insert into fic_expense_categories (organization_id, name) values (${orgId}, ${name}) returning id`,
      );
      const id = rows[0]?.id;
      if (!id) throw new Error('Categoria non inserita');
      categoryIds.push(id);
    }
    const [movement] = await ctx.db.execute<{ id: string }>(sql`
      select t.id from bank_transactions t join bank_accounts a on a.id = t.account_id
      where t.organization_id = ${orgId} and a.iban = ${iban} limit 1`);
    if (!movement) throw new Error('Movimento non trovato');
    const classified = await ctx.api(`/bank-transactions/${movement.id}/classification`, {
      body: { outcome: 'expense', categoryId: categoryIds[0], expectedVersion: 0 },
    });
    if (classified.status !== 201 && classified.status !== 200) fail('classificazione', classified);
    for (const [index, categoryId] of categoryIds.entries()) {
      const reply = await ctx.api('/manual-expenses', {
        body: {
          spentOn: '2026-04-02',
          amount: `${index + 1}.00`,
          counterparty: `${sentinels.note} ${index}`,
          categoryId,
          description: `Spesa ostile ${index}`,
          receiptNumber: `R-${index}`,
          receiptIssuer: sentinels.email,
        },
      });
      if (reply.status !== 201) fail(`spesa a mano ${index}`, reply);
      cases += 1;
    }

    const exported = await ctx.api('/management-accounts/export.csv?year=2026');
    if (exported.status !== 200) fail('esportazione', exported);
    const safety = csvSafety(exported.text);
    const parsed = parseCsv(exported.text);
    const quotedValues = new Set(parsed.rows.flat().filter((cell) => cell.quoted).map((cell) => cell.value));
    // Le categorie stanno dentro le voci («Costi · <categoria>»): si cercano spianate dentro le celle tra virgolette.
    const quotedCells = [...quotedValues];
    const flat = (name: string) => name.replace(/\r\n|\r|\n/g, ' ');
    const present = names.filter((name) => quotedCells.some((cell) => cell.includes(flat(name)))).length;
    const accountPresent = quotedValues.has(expectedCellText(accountName));
    const leaked = findSentinels(exported.text, sentinels);
    checks.push(
      loadCheck('CSV_HOSTILE_NAMES_PRESENT', 'Categorie ostili presenti nel CSV dentro una cella tra virgolette', names.length, present),
      loadCheck('CSV_HOSTILE_ACCOUNT_PROTECTED', 'Nome del conto che inizia con «=» presente come cella protetta', true, accountPresent),
      loadCheck('CSV_FORMULA_CELLS', 'Celle di testo che un foglio di calcolo leggerebbe come formula', 0, safety.formulaCells),
      loadCheck('CSV_UNQUOTED_TEXT', 'Celle di testo senza virgolette', 0, safety.unquotedText),
      loadCheck('CSV_ROWS_UNBROKEN', 'Ritorni a capo dentro le celle o fuori dalle righe CRLF', 0, safety.newlinesInCells + safety.bareNewlines),
      loadCheck('CSV_WELL_FORMED', 'Virgolette non chiuse o caratteri dopo la chiusura', 0, safety.malformed),
      loadCheck('CSV_NO_COUNTERPARTY', 'Nomi di controparti, IBAN o email delle ricevute nel CSV', 0, leaked.length),
    );
    notes.push(`${names.length} categorie ostili, ${cases} spese a mano, ${parsed.rows.length} righe nel CSV.`);
    notes.push('Le categorie entrano nel CSV dentro le voci («Costi · …», «Uscite · Spese · …»); il nome del conto, all’inizio della cella, prova l’apostrofo.');
    if (leaked.length > 0) notes.push(`Sentinelle trovate nel CSV: ${leaked.join(', ')}`);
    return { key: 'management_csv', description: DESCRIPTION, cases, durationMs: Date.now() - started, error: null, checks, notes };
  } catch (error) {
    return {
      key: 'management_csv',
      description: DESCRIPTION,
      cases,
      durationMs: Date.now() - started,
      error: safeErrorText(error),
      checks,
      notes,
    };
  }
}
