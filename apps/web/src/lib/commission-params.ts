// Filtri degli elenchi delle provvigioni: dall'indirizzo della pagina (?agente=…&stato=…&dal=…&pagina=…) alla
// richiesta all'API (?supplierId=…&status=…&from=…&limit=…&offset=…). Le provvigioni non hanno ricerca testuale
// (gli schemi dell'API la rifiuterebbero). Valori non ammessi o malformati si ignorano: la pagina mostra l'elenco
// senza quel filtro invece di un errore. Logica pura, provata in commission-params.test.ts.
import {
  COMMISSION_AGREEMENT_STATUSES,
  COMMISSION_KINDS,
  COMMISSION_SCOPES,
  COMMISSION_STATUSES,
} from '@iconweave/contracts';
import { apiListQuery, type FilterSpec, type ListParams, readListParams, type SearchParams } from './list-params';

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Data `AAAA-MM-GG` che esiste davvero nel calendario. */
export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

type FreeKind = 'uuid' | 'date';

interface FreeFilter {
  param: string;
  apiParam: string;
  kind: FreeKind;
}

/** Elenco: filtri a scelta (valori ammessi) e filtri liberi (identificativi e date, controllati solo nel formato). */
export interface CommissionListSpec {
  choices: readonly FilterSpec[];
  free: readonly FreeFilter[];
}

const AGENT: FreeFilter = { param: 'agente', apiParam: 'supplierId', kind: 'uuid' };
const FROM: FreeFilter = { param: 'dal', apiParam: 'from', kind: 'date' };
const TO: FreeFilter = { param: 'al', apiParam: 'to', kind: 'date' };

/** Righe di maturato e storni (il periodo è sulla data di maturazione). */
export const COMMISSION_LIST: CommissionListSpec = {
  choices: [
    { param: 'stato', apiParam: 'status', values: COMMISSION_STATUSES },
    { param: 'tipo', apiParam: 'kind', values: COMMISSION_KINDS },
    { param: 'anomalia', apiParam: 'anomaly', values: ['true'] },
  ],
  free: [AGENT, { param: 'accordo', apiParam: 'agreementId', kind: 'uuid' }, FROM, TO],
};

export const AGREEMENT_LIST: CommissionListSpec = {
  choices: [
    { param: 'ambito', apiParam: 'scope', values: COMMISSION_SCOPES },
    { param: 'stato', apiParam: 'status', values: COMMISSION_AGREEMENT_STATUSES },
  ],
  free: [AGENT],
};

export const PAYMENT_LIST: CommissionListSpec = { choices: [], free: [AGENT, FROM, TO] };

export function readCommissionParams(searchParams: SearchParams, spec: CommissionListSpec): ListParams {
  const params = readListParams(searchParams, spec.choices);
  params.q = '';
  for (const filter of spec.free) {
    const value = first(searchParams[filter.param]).trim();
    if (filter.kind === 'uuid' && UUID.test(value)) params.filters[filter.param] = value.toLowerCase();
    if (filter.kind === 'date' && isIsoDate(value)) params.filters[filter.param] = value;
  }
  const { dal, al } = params.filters;
  if (dal && al && dal > al) delete params.filters.al;
  return params;
}

export function commissionApiQuery(params: ListParams, spec: CommissionListSpec, pageSize?: number): string {
  const free = spec.free.map((filter) => ({ param: filter.param, apiParam: filter.apiParam, values: [] }));
  return apiListQuery(params, [...spec.choices, ...free], pageSize);
}

/** C'è almeno un filtro attivo. */
export const hasCommissionFilters = (params: ListParams): boolean => Object.values(params.filters).some(Boolean);
