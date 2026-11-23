// Lettura di un estratto conto CAMT.053 caricato dal proprietario (puntata 55). Nessun servizio esterno: il file arriva
// dall'interfaccia e si legge qui, in memoria. La forma conservata la decide la regola pura di core
// (`mapCamt053Document`); qui solo il file: dimensione, codifica, divieto della DTD e lettura XML sicura.
//
// Perché qui e non in core: serve una libreria XML matura (`fast-xml-parser` 5.11.2, versione esatta), e core resta
// senza dipendenze. Lettura sicura, in quest'ordine:
// 1. tetto `BANK_STATEMENT_MAX_BYTES` prima di qualunque lettura (file vuoto ⇒ `CAMT_EMPTY`);
// 2. UTF-8 stretto (una sequenza non valida o una dichiarazione con un'altra codifica ⇒ `CAMT_ENCODING`);
// 3. `<!DOCTYPE` o `<!ENTITY` in qualunque punto ⇒ `CAMT_DTD_FORBIDDEN`, prima del lettore: niente entità esterne
//    (XXE) né espansioni a catena («billion laughs»);
// 4. controllo di buona forma (`XMLValidator`) ⇒ `CAMT_MALFORMED`;
// 5. lettura con elaborazione delle entità spenta (`processEntities: false`), valori sempre come testo (nessuna
//    conversione in numero: gli importi restano esatti), al più 100 livelli; le sole entità predefinite di XML e i
//    riferimenti numerici li decodifica `decodeXmlText` di core, ogni altra entità ⇒ `CAMT_MALFORMED`.
import {
  BANK_STATEMENT_MAX_BYTES,
  Camt053Error,
  type Camt053Document,
  type CamtErrorCode,
  type CamtErrorDetails,
  decodeXmlText,
  mapCamt053Document,
  type XmlElement,
  type XmlNode,
} from '@iconweave/core';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export interface Camt053ReadError {
  code: CamtErrorCode;
  message: string;
  details: CamtErrorDetails;
}

export type Camt053ReadResult = { ok: true; document: Camt053Document } | { ok: false; error: Camt053ReadError };

const fail = (code: CamtErrorCode, message: string, details: CamtErrorDetails = {}): Camt053ReadResult => ({
  ok: false,
  error: { code, message, details },
});

const PARSER_OPTIONS = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: false,
  htmlEntities: false,
  trimValues: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  removeNSPrefix: false,
  maxNestedTags: 100,
} as const;

/** Nome locale di un elemento o di un attributo (`ns2:Stmt` ⇒ `Stmt`; `@_xmlns:ns2` resta com'è). */
const localName = (key: string): string => (key.startsWith('@_') ? key : key.slice(key.indexOf(':') + 1));

/**
 * Albero del lettore ⇒ albero per core: nomi senza prefisso, testo decodificato, oggetti senza prototipo (un elemento
 * chiamato `__proto__` resta un nome qualunque). Due nomi che diventano uguali senza prefisso si mettono in fila.
 */
function normalize(node: unknown): XmlNode {
  if (typeof node === 'string') return decodeXmlText(node);
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map(normalize);
  if (typeof node !== 'object' || node === null) return '';
  const result = Object.create(null) as XmlElement;
  for (const [key, value] of Object.entries(node)) {
    const name = localName(key);
    const normalized = normalize(value);
    if (Object.hasOwn(result, name)) {
      const previous = result[name] as XmlNode;
      result[name] = [...(Array.isArray(previous) ? previous : [previous]), ...(Array.isArray(normalized) ? normalized : [normalized])];
    } else {
      result[name] = normalized;
    }
  }
  return result;
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.startsWith('﻿') ? text.slice(1) : text;
  } catch {
    return null;
  }
}

/** Legge il file. Mai un'eccezione per un file sbagliato: l'esito dice il motivo (`CAMT_*`) e dove. */
export function readCamt053(bytes: Uint8Array): Camt053ReadResult {
  if (bytes.byteLength === 0) return fail('CAMT_EMPTY', 'Il file è vuoto.');
  if (bytes.byteLength > BANK_STATEMENT_MAX_BYTES) {
    return fail('CAMT_TOO_LARGE', `Il file supera il tetto di ${BANK_STATEMENT_MAX_BYTES / (1024 * 1024)} MB.`, {
      bytes: bytes.byteLength,
      max: BANK_STATEMENT_MAX_BYTES,
    });
  }
  const text = decodeUtf8(bytes);
  if (text === null) return fail('CAMT_ENCODING', 'Il file non è testo UTF-8 valido.');
  const declared = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(text)?.[1];
  if (declared !== undefined && !/^utf-?8$/i.test(declared)) {
    return fail('CAMT_ENCODING', `Il file dichiara la codifica ${declared.slice(0, 20)}: si accetta solo UTF-8.`);
  }
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) {
    return fail('CAMT_DTD_FORBIDDEN', 'Il file contiene una dichiarazione DOCTYPE o ENTITY: per sicurezza non si legge.');
  }
  const valid = XMLValidator.validate(text);
  if (valid !== true) {
    return fail('CAMT_MALFORMED', 'Il file non è XML ben formato.', { line: valid.err.line });
  }
  let parsed: unknown;
  try {
    parsed = new XMLParser(PARSER_OPTIONS).parse(text);
  } catch {
    return fail('CAMT_MALFORMED', 'Il file non è XML ben formato.');
  }
  if (typeof parsed !== 'object' || parsed === null) return fail('CAMT_MALFORMED', 'Il file non è XML ben formato.');
  const roots = Object.keys(parsed).filter((key) => !key.startsWith('?'));
  const rootKey = roots.length === 1 ? roots[0] : undefined;
  if (rootKey === undefined || localName(rootKey) !== 'Document') {
    return fail('CAMT_UNSUPPORTED_VERSION', 'Il file non è un estratto conto CAMT.053: manca l\'elemento Document.');
  }
  const rawRoot = (parsed as Record<string, unknown>)[rootKey];
  const prefix = rootKey.includes(':') ? rootKey.slice(0, rootKey.indexOf(':')) : null;
  const namespaceAttribute = prefix === null ? '@_xmlns' : `@_xmlns:${prefix}`;
  const rawNamespace =
    typeof rawRoot === 'object' && rawRoot !== null && Object.hasOwn(rawRoot, namespaceAttribute)
      ? (rawRoot as Record<string, unknown>)[namespaceAttribute]
      : null;
  try {
    const root = normalize(rawRoot);
    return { ok: true, document: mapCamt053Document(root, typeof rawNamespace === 'string' ? rawNamespace : null) };
  } catch (error) {
    if (error instanceof Camt053Error) return fail(error.code, error.message, error.details);
    throw error;
  }
}
