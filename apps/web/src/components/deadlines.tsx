// Scadenze come righe dell'elenco: data, giorni mancanti o di ritardo, titolo con il collegamento all'origine, tipo,
// controparte e importo, stato. Lo stato lo calcola l'API: qui si mostra. Usato da scadenzario, schede e Home.
import type { DeadlineResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { DEADLINE_KIND, DEADLINE_STATE, dueText, originHref } from '../lib/accounting-labels';
import { formatAmount, formatDate } from '../lib/format';
import { ContractIcon, DeadlineIcon, RepeatIcon, TaxIcon } from './icons';
import { Pill } from './ui';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

/** Etichetta dello stato calcolato. */
export function DeadlineStatePill({ deadline }: { deadline: Pick<DeadlineResponse, 'state'> }) {
  const state = DEADLINE_STATE[deadline.state];
  return <Pill tone={state.tone}>{state.label}</Pill>;
}

const monthShort = (iso: string): string =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'UTC', month: 'short' }).format(new Date(`${iso}T00:00:00Z`));

/** Riquadro della data: giorno grande, mese e anno sotto. Bordo colorato secondo lo stato. */
function DateChip({ dueOn, state }: { dueOn: string; state: DeadlineResponse['state'] }) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dueOn);
  return (
    <span className={cx('dl-date', `dl-date-${state}`)} aria-hidden="true">
      <span className="dl-date-day">{valid ? Number(dueOn.slice(8, 10)) : '—'}</span>
      <span className="dl-date-month">{valid ? `${monthShort(dueOn)} ${dueOn.slice(2, 4)}` : ''}</span>
    </span>
  );
}

export function kindIcon(kind: DeadlineResponse['kind'], size = 16): ReactNode {
  if (kind === 'contract_renewal') return <ContractIcon size={size} />;
  if (kind === 'subscription_renewal') return <RepeatIcon size={size} />;
  if (kind === 'f24' || kind === 'tax') return <TaxIcon size={size} />;
  return <DeadlineIcon size={size} />;
}

/**
 * Riga di una scadenza. `today` è la data di oggi secondo l'API (per i giorni mancanti); `actions` sono i pulsanti
 * (chiudi, modifica, annulla) scelti dalla pagina; `compact` toglie tipo e origine (schede del record di origine).
 */
export function DeadlineItem({
  deadline,
  today,
  actions,
  compact = false,
}: {
  deadline: DeadlineResponse;
  today: string;
  actions?: ReactNode;
  compact?: boolean;
}) {
  const href = originHref(deadline.origin);
  const when = dueText(deadline.dueOn, today, deadline.state);
  const origin = deadline.origin;
  const facts = [
    origin?.counterparty ?? null,
    origin?.amount ? formatAmount(origin.amount, origin.currency ?? 'EUR') : null,
  ].filter((value): value is string => Boolean(value));
  return (
    <li className={cx('ui-row', 'dl-item', `dl-${deadline.state}`)}>
      <DateChip dueOn={deadline.dueOn} state={deadline.state} />
      <span className="ui-item-text">
        <span className="ui-item-title">
          {href && !compact ? (
            <Link href={href} className="ui-row-link">
              {deadline.title}
            </Link>
          ) : (
            deadline.title
          )}
        </span>
        <span className="dl-meta">
          <span className={cx('dl-when', `dl-when-${deadline.state}`)}>
            {formatDate(deadline.dueOn, 'long')}
            {when && <> · {when}</>}
          </span>
          {!compact && (
            <span className="dl-kind">
              {kindIcon(deadline.kind)} {DEADLINE_KIND[deadline.kind]}
            </span>
          )}
          {!compact && facts.length > 0 && <span>{facts.join(' · ')}</span>}
        </span>
        {deadline.state === 'closed' && deadline.closureEvidence && (
          <span className="dl-evidence">Evidenza: {deadline.closureEvidence}</span>
        )}
      </span>
      <span className="dl-side">
        <DeadlineStatePill deadline={deadline} />
        {actions}
      </span>
    </li>
  );
}

export function DeadlineList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="ui-list dl-list" aria-label={label}>
      {children}
    </ul>
  );
}
