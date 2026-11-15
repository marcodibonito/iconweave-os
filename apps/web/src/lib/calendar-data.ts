// Letture del calendario dall'API, per le pagine: elenchi letti per intero a pagine da 100 (il massimo dell'API), con
// un tetto di pagine. Oltre il tetto l'elenco si dice incompleto, mai completato a occhio.
import {
  type CalendarDeadlineStatusResponse,
  type CalendarEventState,
  type DeadlineResponse,
  type ListResponse,
} from '@iconweave/contracts';
import { type ApiRead, apiGet } from './api-data';
import { monthBounds, type YearMonth } from './calendar-view';
import { LOOKUP_LIMIT } from './list-params';

export interface AllPages<T> {
  items: T[];
  total: number;
  /** Vero se il tetto di pagine ha lasciato fuori qualcosa. */
  truncated: boolean;
}

/** Tutte le pagine di un elenco (`path` con o senza altri parametri), fino a `maxPages` richieste. */
export async function apiGetAll<T>(path: string, maxPages = 10): Promise<ApiRead<AllPages<T>>> {
  const separator = path.includes('?') ? '&' : '?';
  const items: T[] = [];
  let total = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await apiGet<ListResponse<T>>(`${path}${separator}limit=${LOOKUP_LIMIT}&offset=${page * LOOKUP_LIMIT}`);
    if (result.kind !== 'ok') return result;
    items.push(...result.data.items);
    total = result.data.total;
    if (items.length >= total || result.data.items.length === 0) return { kind: 'ok', data: { items, total, truncated: false } };
  }
  return { kind: 'ok', data: { items, total, truncated: items.length < total } };
}

/** Scadenze aperte del mese (aperte, in scadenza, scadute), dallo scadenzario. */
export const monthDeadlines = (month: YearMonth): Promise<ApiRead<AllPages<DeadlineResponse>>> => {
  const { from, to } = monthBounds(month);
  return apiGetAll<DeadlineResponse>(`/deadlines?view=open&from=${from}&to=${to}`);
};

/** Stato rispetto al calendario di tutte le scadenze del perimetro, per identificativo della scadenza. */
export async function calendarStates(): Promise<ApiRead<{ byId: Map<string, CalendarDeadlineStatusResponse>; truncated: boolean }>> {
  const result = await apiGetAll<CalendarDeadlineStatusResponse>('/calendar/deadlines');
  if (result.kind !== 'ok') return result;
  return {
    kind: 'ok',
    data: { byId: new Map(result.data.items.map((item) => [item.deadlineId, item])), truncated: result.data.truncated },
  };
}

/** Scadenze in uno stato rispetto al calendario (le prime 100, con il totale). */
export const calendarDeadlinesIn = (state: CalendarEventState): Promise<ApiRead<ListResponse<CalendarDeadlineStatusResponse>>> =>
  apiGet<ListResponse<CalendarDeadlineStatusResponse>>(`/calendar/deadlines?state=${state}&limit=${LOOKUP_LIMIT}`);
