// Filtri di audit e registro delle azioni: dall'indirizzo della pagina (?tipo=…&esito=…&agente=…&pagina=…) alla
// richiesta all'API (?kind=…&outcome=…&agentKey=…&limit=…&offset=…). Valori non ammessi si ignorano: la pagina
// mostra l'elenco senza quel filtro invece di un errore. Logica pura, provata in governance-params.test.ts.
import { AUDIT_KINDS, DECISION_OUTCOMES, LEDGER_STATUSES } from '@iconweave/contracts';
import { DENY_RULE_CODES, NON_DENY_RULE_CODES, OPERATIONS } from './governance-labels';
import { apiListQuery, type FilterSpec, type ListParams, readListParams, type SearchParams } from './list-params';

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/** Stessa forma della chiave agente nei contratti: l'elenco degli agenti viene dall'API, qui basta il formato. */
const AGENT_KEY = /^[a-z][a-z0-9_-]{1,39}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OPERATION_TYPES = OPERATIONS.map((operation) => operation.type);

export const AUDIT_FILTERS: readonly FilterSpec[] = [
  { param: 'tipo', apiParam: 'kind', values: AUDIT_KINDS },
  { param: 'esito', apiParam: 'outcome', values: DECISION_OUTCOMES },
  { param: 'regola', apiParam: 'ruleCode', values: [...DENY_RULE_CODES, ...NON_DENY_RULE_CODES] },
  { param: 'operazione', apiParam: 'operationType', values: OPERATION_TYPES },
];

export const LEDGER_FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'status', values: LEDGER_STATUSES },
  { param: 'operazione', apiParam: 'operationType', values: OPERATION_TYPES },
];

/** Filtri liberi controllati solo nel formato: agente e azione del registro. */
const FREE_FILTERS = [
  { param: 'agente', apiParam: 'agentKey', pattern: AGENT_KEY },
  { param: 'azione', apiParam: 'ledgerId', pattern: UUID },
] as const;

/** Audit e registro non hanno ricerca testuale (lo schema dell'API la rifiuterebbe): la si toglie sempre. */
function readParams(searchParams: SearchParams, filters: readonly FilterSpec[], free: readonly string[]): ListParams {
  const params = readListParams(searchParams, filters);
  params.q = '';
  for (const filter of FREE_FILTERS) {
    if (!free.includes(filter.param)) continue;
    const value = first(searchParams[filter.param]).trim();
    if (filter.pattern.test(value)) params.filters[filter.param] = filter.param === 'azione' ? value.toLowerCase() : value;
  }
  return params;
}

const freeSpecs = (names: readonly string[]): FilterSpec[] =>
  FREE_FILTERS.filter((filter) => names.includes(filter.param)).map((filter) => ({
    param: filter.param,
    apiParam: filter.apiParam,
    values: [],
  }));

const AUDIT_FREE = ['agente', 'azione'] as const;
const LEDGER_FREE = ['agente'] as const;

export const readAuditParams = (searchParams: SearchParams): ListParams => readParams(searchParams, AUDIT_FILTERS, AUDIT_FREE);
export const readLedgerParams = (searchParams: SearchParams): ListParams => readParams(searchParams, LEDGER_FILTERS, LEDGER_FREE);

export const auditApiQuery = (params: ListParams, pageSize?: number): string =>
  apiListQuery(params, [...AUDIT_FILTERS, ...freeSpecs(AUDIT_FREE)], pageSize);
export const ledgerApiQuery = (params: ListParams, pageSize?: number): string =>
  apiListQuery(params, [...LEDGER_FILTERS, ...freeSpecs(LEDGER_FREE)], pageSize);

/** C'è almeno un filtro attivo. */
export const hasFilters = (params: ListParams): boolean => Object.values(params.filters).some(Boolean);
