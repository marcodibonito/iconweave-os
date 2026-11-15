// Rimandi del cruscotto dell'amministrazione: un `FinanceLink` dell'API (elenco dell'API e parametri che ritrovano il
// numero) diventa l'indirizzo della pagina dell'interfaccia che mostra quell'elenco, con i filtri che la pagina sa
// applicare. Quello che la pagina non sa filtrare si dice (`unapplied`): il collegamento porta comunque alla pagina
// giusta, mai a una pagina sbagliata. Logica pura, provata in finance-links.test.ts.
import {
  DEADLINE_KINDS,
  type FinanceLink,
  INVOICE_DOCUMENT_TYPES,
  INVOICE_PAYMENT_STATUSES,
  LEAD_STATUSES,
  OPPORTUNITY_STAGES,
  SUBSCRIPTION_STATUSES,
  TAX_PAYMENT_SOURCES,
  TAX_PAYMENT_STATUSES,
  COMMISSION_STATUSES,
} from '@iconweave/contracts';
import { DEADLINE_VIEW_TABS } from './accounting-labels';
import { COUNTERPARTY, isEntityId } from './invoice-params';
import { isSummaryYear, lastDayOfMonth } from './invoice-period';
import type { SearchParams } from './list-params';

/** Parametro dell'API che la pagina non applica, con il motivo in parole. */
export interface UnappliedFilter {
  param: string;
  reason: string;
}

export interface FinanceHref {
  href: string;
  /** Parametri del rimando che la pagina non sa applicare: l'elenco mostra più righe di quelle del numero. */
  unapplied: UnappliedFilter[];
  /**
   * Filtri che la pagina aggiunge da sé e che il rimando non chiede (per esempio l'anno in corso in `/fatture`):
   * l'elenco può mostrare meno righe di quelle del numero.
   */
  added: string[];
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function build(base: string, params: Array<[string, string]>): string {
  const query = new URLSearchParams(params).toString();
  return query ? `${base}?${query}` : base;
}

/**
 * Intervallo di date dell'API ⇒ periodo di `/fatture` (anno intero o un mese). Un intervallo che non coincide con un
 * anno o un mese dello stesso anno ⇒ l'anno di inizio, con l'intervallo segnalato come non applicato.
 */
function invoicePeriod(from: string | undefined, to: string | undefined): { anno?: string; mese?: string; exact: boolean } {
  const start = from ? ISO_DATE.exec(from) : null;
  const end = to ? ISO_DATE.exec(to) : null;
  if (!start && !end) return { exact: true };
  const startYear = start ? Number(start[1]) : null;
  const endYear = end ? Number(end[1]) : null;
  const year = startYear ?? endYear;
  if (year === null || !isSummaryYear(year)) return { exact: false };
  if (start && end && startYear === endYear) {
    const [sm, sd, em, ed] = [Number(start[2]), Number(start[3]), Number(end[2]), Number(end[3])];
    if (sm === 1 && sd === 1 && em === 12 && ed === 31) return { anno: String(year), exact: true };
    if (sm === em && sd === 1 && ed === lastDayOfMonth(year, sm)) return { anno: String(year), mese: String(sm), exact: true };
  }
  return { anno: String(year), exact: false };
}

const DEADLINE_TAB_VIEWS: readonly string[] = DEADLINE_VIEW_TABS.map((tab) => tab.view);

/** Traduce un rimando dell'API nell'indirizzo della pagina dell'interfaccia. */
export function financeHref(link: FinanceLink): FinanceHref {
  const query = link.query;
  const params: Array<[string, string]> = [];
  const unapplied: UnappliedFilter[] = [];
  const added: string[] = [];
  const handled = new Set<string>();
  /** Parametro a scelta: si applica se il valore è tra quelli che la pagina conosce. */
  const choice = (apiParam: string, pageParam: string, values: readonly string[], skip?: string) => {
    const value = query[apiParam];
    if (value === undefined) return;
    handled.add(apiParam);
    if (value === skip) return;
    if (values.includes(value)) params.push([pageParam, value]);
    else unapplied.push({ param: apiParam, reason: `valore «${value}» che la pagina non filtra` });
  };

  let base: string;
  switch (link.list) {
    case 'invoices': {
      base = '/fatture';
      // Emesse: vista predefinita, fuori dall'indirizzo.
      choice('direction', 'verso', ['received'], 'issued');
      choice('paymentStatus', 'stato', INVOICE_PAYMENT_STATUSES);
      choice('documentType', 'tipo', INVOICE_DOCUMENT_TYPES);
      handled.add('from').add('to');
      const period = invoicePeriod(query.from, query.to);
      if (period.anno) params.push(['anno', period.anno]);
      if (period.mese) params.push(['mese', period.mese]);
      if (!period.exact) unapplied.push({ param: 'from-to', reason: "l'elenco delle fatture filtra per anno o per mese, non per un intervallo qualsiasi" });
      // Cliente o fornitore: filtro esatto per identificativo (`cliente` nelle emesse, `fornitore` nelle ricevute).
      const direction = query.direction === 'received' ? 'received' : 'issued';
      let party = false;
      for (const kind of ['client', 'supplier'] as const) {
        const spec = COUNTERPARTY[kind];
        const value = query[spec.apiParam];
        if (value === undefined) continue;
        handled.add(spec.apiParam);
        if (spec.direction !== direction) unapplied.push({ param: spec.apiParam, reason: `il filtro per ${spec.noun} vale solo per le fatture ${spec.direction === 'issued' ? 'emesse' : 'ricevute'}` });
        else if (!isEntityId(value)) unapplied.push({ param: spec.apiParam, reason: `${spec.noun} «${value}» non valido` });
        else {
          params.push([spec.param, value]);
          party = true;
        }
      }
      // Senza anno l'elenco delle fatture mostra l'anno in corso (con il filtro per controparte, tutti gli anni): un
      // filtro in più che il rimando non chiede.
      if (!period.anno && !party) added.push("l'elenco delle fatture mostra un anno alla volta (l'anno in corso)");
      break;
    }
    case 'invoice_monthly_summary': {
      base = '/fatture';
      choice('direction', 'verso', ['received'], 'issued');
      const year = query.year;
      if (year !== undefined) {
        handled.add('year');
        if (/^\d{4}$/.test(year) && isSummaryYear(Number(year))) params.push(['anno', year]);
        else unapplied.push({ param: 'year', reason: `anno «${year}» fuori dall'intervallo consultabile` });
      }
      break;
    }
    case 'deadlines': {
      base = '/scadenze';
      const view = query.view;
      if (view !== undefined) {
        handled.add('view');
        if (view === 'open') {
          // vista predefinita: fuori dall'indirizzo
        } else if (view === 'upcoming') {
          // «In arrivo» non è una vista della pagina: sono le aperte da oggi in avanti. Con la data di inizio la vista
          // predefinita (aperte) filtrata dal giorno dà lo stesso elenco; senza, si segnala.
          if (query.from === undefined) unapplied.push({ param: 'view', reason: 'la pagina non ha la vista «in arrivo»: mostra tutte le aperte' });
        } else if (DEADLINE_TAB_VIEWS.includes(view)) params.push(['vista', view]);
        else unapplied.push({ param: 'view', reason: `la pagina non ha la vista «${view}»` });
      }
      choice('kind', 'tipo', DEADLINE_KINDS);
      for (const [apiParam, pageParam] of [
        ['from', 'dal'],
        ['to', 'al'],
      ] as const) {
        const value = query[apiParam];
        if (value === undefined) continue;
        handled.add(apiParam);
        if (ISO_DATE.test(value)) params.push([pageParam, value]);
        else unapplied.push({ param: apiParam, reason: `data «${value}» non valida` });
      }
      break;
    }
    case 'subscriptions':
      base = '/abbonamenti';
      choice('direction', 'verso', ['purchased'], 'sold');
      choice('status', 'stato', SUBSCRIPTION_STATUSES);
      break;
    case 'tax_payments':
      base = '/f24';
      choice('status', 'stato', TAX_PAYMENT_STATUSES);
      choice('source', 'origine', TAX_PAYMENT_SOURCES);
      break;
    case 'commissions': {
      base = '/provvigioni';
      choice('status', 'stato', COMMISSION_STATUSES);
      const agent = query.supplierId;
      if (agent !== undefined) {
        handled.add('supplierId');
        if (agent.trim() !== '') params.push(['agente', agent]);
        else unapplied.push({ param: 'supplierId', reason: 'agente non indicato' });
      }
      break;
    }
    case 'commission_reviews':
      // La pagina mostra gli esami aperti in cima e quelli chiusi come storia recente: «aperti» è la vista naturale.
      base = '/provvigioni/da-esaminare';
      if (query.status !== undefined) {
        handled.add('status');
        if (query.status !== 'open') unapplied.push({ param: 'status', reason: `la pagina mostra gli esami aperti in cima, non solo quelli «${query.status}»` });
      }
      break;
    case 'commission_payments':
      base = '/provvigioni/pagamenti';
      break;
    case 'opportunities':
      base = '/crm/trattative';
      choice('stage', 'fase', OPPORTUNITY_STAGES);
      break;
    case 'leads':
      base = '/crm';
      choice('status', 'stato', LEAD_STATUSES);
      break;
    default: {
      // Elenco sconosciuto (contratto più nuovo dell'interfaccia): nessun indirizzo inventato.
      const unknown: never = link.list;
      return { href: '/amministrazione', unapplied: [{ param: 'list', reason: `elenco «${String(unknown)}» sconosciuto all'interfaccia` }], added };
    }
  }
  for (const param of Object.keys(query)) {
    if (!handled.has(param)) unapplied.push({ param, reason: `parametro «${param}» che la pagina non filtra` });
  }
  return { href: build(base, params), unapplied, added };
}

/** Frase breve per chi segue il rimando, quando l'elenco non ritrova esattamente il numero; null se lo ritrova. */
export function hrefCaveat(target: FinanceHref): string | null {
  const notes = [...target.unapplied.map((item) => item.reason), ...target.added];
  return notes.length === 0 ? null : `Attenzione: ${notes.join('; ')}.`;
}

/** Anno del cruscotto dall'indirizzo (`?anno=AAAA`); assente o fuori intervallo ⇒ null, e l'API usa l'anno in corso a Roma. */
export function readFinanceYear(searchParams: SearchParams): number | null {
  const raw = searchParams.anno;
  const text = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  return /^\d{4}$/.test(text) && isSummaryYear(Number(text)) ? Number(text) : null;
}
