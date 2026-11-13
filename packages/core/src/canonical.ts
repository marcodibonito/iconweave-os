import { createHash } from 'node:crypto';

/** Valore JSON. Il payload di un'azione è sempre un oggetto JSON. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export class CanonicalJsonError extends Error {
  readonly code = 'CANONICAL_JSON_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
  }
}

/** Confronto per punto di codice UTF-16: stabile, indipendente dalla lingua dell'ambiente. */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function write(value: unknown, path: string, seen: Set<object>): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new CanonicalJsonError(`${path}: numero non finito`);
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'object': {
      if (seen.has(value)) throw new CanonicalJsonError(`${path}: riferimento circolare`);
      seen.add(value);
      try {
        if (Array.isArray(value)) {
          return `[${value.map((item, index) => write(item, `${path}[${index}]`, seen)).join(',')}]`;
        }
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null) {
          throw new CanonicalJsonError(`${path}: è ammesso solo un oggetto semplice`);
        }
        const keys = Object.keys(value).sort(byCodeUnit);
        const record = value as Record<string, unknown>;
        return `{${keys.map((key) => `${JSON.stringify(key)}:${write(record[key], `${path}.${key}`, seen)}`).join(',')}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      throw new CanonicalJsonError(`${path}: valore senza rappresentazione JSON (${typeof value})`);
  }
}

/**
 * JSON canonico: chiavi ordinate per punto di codice a ogni profondità, nessuno spazio, liste nell'ordine dato.
 * Rifiuta ciò che JSON non rappresenta in modo univoco (undefined, NaN, date, classi, cicli).
 */
export function canonicalJson(value: unknown): string {
  return write(value, '$', new Set());
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Hash canonico del payload: SHA-256 esadecimale del JSON canonico. */
export function payloadHash(payload: unknown): string {
  return sha256(canonicalJson(payload));
}

/**
 * Chiave di idempotenza dell'azione logica: `sha256(azienda | azione logica | operazione | hash del payload)`.
 * I quattro valori non contengono `|` (identificativi e hash con formato fisso, vedi `LOGICAL_ACTION_ID_PATTERN`).
 */
export function idempotencyKey(input: {
  organizationId: string;
  logicalActionId: string;
  operationType: string;
  payloadHash: string;
}): string {
  return sha256([input.organizationId, input.logicalActionId, input.operationType, input.payloadHash].join('|'));
}

/** Identificativo dell'azione logica: stabile, scelto da chi propone l'azione, senza `|`. */
export const LOGICAL_ACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;
