'use client';

import Link from 'next/link';
import { useState } from 'react';
import { type DayMark, isoDate, monthLabel, WEEKDAY_SHORT, weekDays, zonedParts } from '../lib/calendar';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { useNow } from './use-now';

const MARK_CLASS: Record<DayMark['tone'], string> = { overdue: 'week-overdue', due: 'week-due', open: '' };

/**
 * Testata del calendario della Home, come nel riferimento: nome del mese, frecce per cambiare settimana e striscia dei
 * sette giorni con oggi nel cerchio. I giorni con scadenze aperte hanno il punto e portano allo scadenzario di quel
 * giorno (`marks`, dati veri dell'API).
 */
export function WeekStrip({ marks = [] }: { marks?: readonly DayMark[] }) {
  const byDay = new Map(marks.map((mark) => [mark.iso, mark]));
  const today = zonedParts(useNow());
  const todayIso = isoDate(today);
  const [offset, setOffset] = useState(0);
  const days = weekDays(today, offset);
  const first = days[0] ?? { year: today.year, month: today.month };
  const label = monthLabel(first.year, first.month);
  return (
    <>
      <header className="ui-card-head week-head">
        <h2 className="ui-card-title" aria-live="polite" suppressHydrationWarning>
          {label}
        </h2>
        <div className="week-arrows">
          <button type="button" className="ui-icon-button" aria-label="Settimana precedente" onClick={() => setOffset(offset - 1)}>
            <ChevronLeftIcon size={15} />
          </button>
          <button type="button" className="ui-icon-button" aria-label="Settimana successiva" onClick={() => setOffset(offset + 1)}>
            <ChevronRightIcon size={15} />
          </button>
        </div>
      </header>
      <ol className="week-strip" aria-label={`Settimana dal ${days[0]?.day ?? ''} ${label}`} suppressHydrationWarning>
        {days.map((day, index) => {
          const mark = byDay.get(day.iso);
          const isToday = day.iso === todayIso;
          const classes = ['week-day', isToday && 'week-today', mark && 'week-marked', mark && MARK_CLASS[mark.tone]].filter(Boolean).join(' ');
          return (
            <li key={day.iso} className={classes}>
              <span aria-hidden="true">{WEEKDAY_SHORT[index]}</span>
              {mark?.href ? (
                <Link
                  href={mark.href}
                  className="week-num"
                  aria-current={isToday ? 'date' : undefined}
                  aria-label={`${WEEKDAY_SHORT[index]} ${day.day}${mark.label ? `: ${mark.label}` : ''}`}
                  title={mark.label}
                >
                  {day.day}
                </Link>
              ) : (
                <span className="week-num" aria-current={isToday ? 'date' : undefined}>
                  <span className="sr-only">{WEEKDAY_SHORT[index]} </span>
                  {day.day}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
