// Estratti conto CSV ed Excel costruiti a mano per le prove (puntata 56): mai file bancari veri. I byte si generano qui,
// nella prova; gli archivi XLSX ostili (macro, parti che si gonfiano, formule senza valore, DOCTYPE) anche.
import { strToU8, zipSync, type Zippable } from 'fflate';

/** CSV dalle righe: celle con il separatore, le virgolette o un a capo tra virgolette (RFC 4180). */
export function bankCsvText(rows: readonly (readonly string[])[], delimiter = ';', newline = '\r\n'): string {
  const quote = (cell: string) => (/["\r\n]/.test(cell) || cell.includes(delimiter) ? `"${cell.replace(/"/g, '""')}"` : cell);
  return rows.map((row) => row.map(quote).join(delimiter)).join(newline) + newline;
}

/** Byte del CSV nella codifica indicata (Windows-1252 per i soli caratteri latini delle prove). */
export function bankCsvBytes(rows: readonly (readonly string[])[], options: { delimiter?: string; encoding?: 'utf-8' | 'windows-1252'; bom?: boolean } = {}): Uint8Array {
  const text = bankCsvText(rows, options.delimiter ?? ';');
  const body = options.encoding === 'windows-1252' ? Uint8Array.from(Buffer.from(text, 'latin1')) : strToU8(text);
  if (!options.bom) return body;
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(body, 3);
  return out;
}

/** Cella di un foglio d'esempio: testo, numero, formula con o senza valore salvato, booleano. */
export type FixtureXlsxCell = string | number | null | { formula: string; value?: number | string } | { bool: boolean } | { inline: string };

export interface FixtureXlsxSheet {
  name: string;
  rows: readonly (readonly FixtureXlsxCell[])[];
}

export interface FixtureXlsxOptions {
  sheets: readonly FixtureXlsxSheet[];
  date1904?: boolean;
  /** Parti aggiunte o sostituite nell'archivio (per i casi ostili). */
  extraParts?: Readonly<Record<string, Uint8Array | string>>;
  /** Tipo del contenuto della cartella di lavoro (per simulare un `.xlsm`). */
  workbookContentType?: string;
  /** Compressione (0 = nessuna): per i casi ostili. */
  level?: 0 | 6 | 9;
}

const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function column(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** Cartella di lavoro XLSX minima ma completa (tipi, relazioni, testi condivisi, fogli), come la salva Excel. */
export function bankXlsxBytes(options: FixtureXlsxOptions): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const sharedOf = (text: string) => {
    const known = sharedIndex.get(text);
    if (known !== undefined) return known;
    shared.push(text);
    sharedIndex.set(text, shared.length - 1);
    return shared.length - 1;
  };
  const sheetXml = (sheet: FixtureXlsxSheet) => {
    const rows = sheet.rows
      .map((row, r) => {
        const cells = row
          .map((cell, c) => {
            const ref = `${column(c)}${r + 1}`;
            if (cell === null || cell === '') return '';
            if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`;
            if (typeof cell === 'string') return `<c r="${ref}" t="s"><v>${sharedOf(cell)}</v></c>`;
            if ('bool' in cell) return `<c r="${ref}" t="b"><v>${cell.bool ? 1 : 0}</v></c>`;
            if ('inline' in cell) return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell.inline)}</t></is></c>`;
            const value = cell.value === undefined ? '' : typeof cell.value === 'number' ? `<v>${cell.value}</v>` : `<v>${xmlEscape(cell.value)}</v>`;
            return `<c r="${ref}"${typeof cell.value === 'string' ? ' t="str"' : ''}><f>${xmlEscape(cell.formula)}</f>${value}</c>`;
          })
          .join('');
        return `<row r="${r + 1}">${cells}</row>`;
      })
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  };
  const sheetParts = options.sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet)] as const);
  const files: Record<string, string | Uint8Array> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${options.workbookContentType ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'}"/>` +
      sheetParts.map(([name]) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `${options.date1904 ? '<workbookPr date1904="1"/>' : '<workbookPr/>'}<sheets>` +
      options.sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheetParts.map(([name], index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${name.slice(3)}"/>`).join('') +
      `<Relationship Id="rId${sheetParts.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  };
  for (const [name, xml] of sheetParts) files[name] = xml;
  files['xl/sharedStrings.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    shared.map((text) => `<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`).join('') +
    '</sst>';
  for (const [name, content] of Object.entries(options.extraParts ?? {})) files[name] = content;
  const zippable: Zippable = {};
  for (const [name, content] of Object.entries(files)) zippable[name] = typeof content === 'string' ? strToU8(content) : content;
  return zipSync(zippable, { level: options.level ?? 6 });
}

/** Tipi del contenuto dei file caricati (gli stessi dell'interfaccia). */
export const BANK_FIXTURE_TYPES = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;
