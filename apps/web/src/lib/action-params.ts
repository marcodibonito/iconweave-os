// Filtri dell'elenco delle azioni logiche: dall'indirizzo della pagina (?stato=…&operazione=…&agente=…&livello=…&tipo=…
// &dal=…&al=…&pagina=…) alla richiesta all'API (?state=…&operationType=…&agentKey=…&level=…&effect=…&from=…&to=…&limit=…
// &offset=…). Valori non ammessi o malformati si ignorano: la pagina mostra l'elenco senza quel filtro. Le operazioni
// tolte dal registro restano filtrabili per tipo dall'indirizzo (forma controllata). Logica pura, provata in
// action-params.test.ts.
import { ACTION_EFFECTS, ACTION_STATES, RISK_LEVELS } from '@iconweave/contracts';
import { apiListQuery, type FilterSpec, type ListParams, readListParams, type SearchParams } from './list-params';

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));

/** Stesse forme dei contratti: l'API ricontrolla comunque. */
const AGENT_KEY = /^[a-z][a-z0-9_-]{1,39}$/;
const OPERATION_TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const ACTION_FILTERS: readonly FilterSpec[] = [
  { param: 'stato', apiParam: 'state', values: ACTION_STATES },
  { param: 'livello', apiParam: 'level', values: RISK_LEVELS },
  { param: 'tipo', apiParam: 'effect', values: ACTION_EFFECTS },
];

const FREE_FILTERS = [
  { param: 'operazione', apiParam: 'operationType', pattern: OPERATION_TYPE },
  { param: 'agente', apiParam: 'agentKey', pattern: AGENT_KEY },
  { param: 'dal', apiParam: 'from', pattern: DAY },
  { param: 'al', apiParam: 'to', pattern: DAY },
] as const;

/** Nessuna ricerca testuale (lo schema dell'API la rifiuterebbe); un periodo rovesciato si ignora tutto. */
export function readActionParams(searchParams: SearchParams): ListParams {
  const params = readListParams(searchParams, ACTION_FILTERS);
  params.q = '';
  for (const filter of FREE_FILTERS) {
    const value = first(searchParams[filter.param]).trim();
    if (filter.pattern.test(value)) params.filters[filter.param] = value;
  }
  const { dal, al } = params.filters;
  if (dal && al && dal > al) {
    delete params.filters.dal;
    delete params.filters.al;
  }
  return params;
}

const SPECS: readonly FilterSpec[] = [
  ...ACTION_FILTERS,
  ...FREE_FILTERS.map((filter) => ({ param: filter.param, apiParam: filter.apiParam, values: [] })),
];

export const actionApiQuery = (params: ListParams, pageSize?: number): string => apiListQuery(params, SPECS, pageSize);

/** C'è almeno un filtro attivo. */
export const hasActionFilters = (params: ListParams): boolean => Object.values(params.filters).some(Boolean);
