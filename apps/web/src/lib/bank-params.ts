// Filtri degli elenchi della Banca (puntata 55) nella regola comune degli elenchi (`FilterSpec`): i valori ammessi
// dei filtri liberi (conto, caricamento, giorni) sono quello scritto nell'indirizzo, se ha la forma giusta; altrimenti
// il filtro si ignora (come ogni valore non ammesso). Logica pura, provata in bank-params.test.ts.
import {
  BANK_ACCOUNT_KINDS,
  BANK_TRANSACTION_DIRECTIONS,
  BANK_TRANSACTION_MATCH_FILTERS,
  BANK_TRANSACTION_TRANSFER_FILTERS,
  INSTALLMENT_MATCH_SITUATIONS,
  INTERNAL_TRANSFER_STATUSES,
  PAYMENT_MATCH_CONFIDENCES,
  PAYMENT_MATCH_STATUSES,
} from '@iconweave/contracts';
import type { FilterSpec, SearchParams } from './list-params';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? '')).trim();

const validDay = (value: string): boolean => {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

/** Un filtro il cui solo valore ammesso è quello dell'indirizzo, se passa il controllo. */
function freeFilter(searchParams: SearchParams, param: string, apiParam: string, accept: (value: string) => boolean): FilterSpec {
  const value = first(searchParams[param]);
  return { param, apiParam, values: value !== '' && accept(value) ? [value] : [] };
}

/** Filtri dei movimenti: conto, caricamento, verso, giroconto (puntata 56), abbinamento (puntata 57), dal giorno, al giorno. */
export function transactionFilters(searchParams: SearchParams): FilterSpec[] {
  return [
    freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value)),
    freeFilter(searchParams, 'caricamento', 'importId', (value) => UUID.test(value)),
    { param: 'verso', apiParam: 'direction', values: BANK_TRANSACTION_DIRECTIONS },
    { param: 'giroconto', apiParam: 'transfer', values: BANK_TRANSACTION_TRANSFER_FILTERS },
    { param: 'abbinamento', apiParam: 'match', values: BANK_TRANSACTION_MATCH_FILTERS },
    freeFilter(searchParams, 'dal', 'from', validDay),
    freeFilter(searchParams, 'al', 'to', validDay),
  ];
}

/** Filtro dei caricamenti: il conto. */
export function importFilters(searchParams: SearchParams): FilterSpec[] {
  return [freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value))];
}

/** Filtri dei conti: lo stato e il tipo (conto bancario o PayPal, puntata 56). */
export const ACCOUNT_FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'active', values: ['true', 'false'] },
  { param: 'tipo', apiParam: 'kind', values: BANK_ACCOUNT_KINDS },
];

/** Filtri dei giroconti confermati, annullati o scartati: conto e stato. */
export function transferFilters(searchParams: SearchParams): FilterSpec[] {
  return [freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value)), { param: 'stato', apiParam: 'status', values: INTERNAL_TRANSFER_STATUSES }];
}

/** Filtro delle proposte di giroconto: il conto. */
export function proposalFilters(searchParams: SearchParams): FilterSpec[] {
  return [freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value))];
}

const INVOICE_DIRECTION_VALUES = ['issued', 'received'] as const;

/** Filtri delle proposte di abbinamento (puntata 57): verso delle fatture, conto, dal giorno, al giorno. */
export function paymentMatchProposalFilters(searchParams: SearchParams): FilterSpec[] {
  return [
    { param: 'verso', apiParam: 'direction', values: INVOICE_DIRECTION_VALUES },
    freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value)),
    freeFilter(searchParams, 'dal', 'from', validDay),
    freeFilter(searchParams, 'al', 'to', validDay),
    { param: 'grado', apiParam: 'confidence', values: PAYMENT_MATCH_CONFIDENCES },
  ];
}

/** Filtri degli abbinamenti confermati o annullati: stato, verso delle fatture, conto. */
export function paymentMatchFilters(searchParams: SearchParams): FilterSpec[] {
  return [
    { param: 'stato', apiParam: 'status', values: PAYMENT_MATCH_STATUSES },
    { param: 'verso', apiParam: 'direction', values: INVOICE_DIRECTION_VALUES },
    freeFilter(searchParams, 'conto', 'accountId', (value) => UUID.test(value)),
  ];
}

/** Filtri delle rate da guardare: situazione e verso delle fatture. */
export const PAYMENT_MATCH_INSTALLMENT_FILTERS: readonly FilterSpec[] = [
  { param: 'situazione', apiParam: 'situation', values: INSTALLMENT_MATCH_SITUATIONS },
  { param: 'verso', apiParam: 'direction', values: INVOICE_DIRECTION_VALUES },
];
