'use client';

import Link from 'next/link';
import { useState } from 'react';
import { type DayMark, isoDate, monthGrid, monthLabel, shiftMonth, WEEKDAY_INITIALS, zonedParts } from '../lib/calendar';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { useNow } from './use-now';

export type { DayMark } from '../lib/calendar';

const MARK_CLASS: Record<DayMark['tone'], string> = { overdue: 'cal-overdue', due: 'cal-due', open: '' };

/**
 * Mese con il giorno di oggi evidenziato e frecce per cambiare mese.
 * `marks` sono i giorni con qualcosa da fare (punto sotto il giorno).
 */
export function MiniCalendar({ marks = [] }: { marks?: readonly DayMark[] }) {
  const byDay = new Map(marks.map((mark) => [mark.iso, mark]));
  const today = zonedParts(useNow());
  const [offset, setOffset] = useState(0);
  const { year, month } = shiftMonth(today.year, today.month, offset);
  const todayIso = isoDate(today);
  const label = monthLabel(year, month);

  return (
    <div className="cal">
      <div className="cal-nav">
        <button type="button" className="ui-icon-button" aria-label="Mese precedente" onClick={() => setOffset(offset - 1)}>
          <ChevronLeftIcon size={18} />
        </button>
        <p className="cal-month" aria-live="polite" suppressHydrationWarning>
          {label}
        </p>
        <button type="button" className="ui-icon-button" aria-label="Mese successivo" onClick={() => setOffset(offset + 1)}>
          <ChevronRightIcon size={18} />
        </button>
      </div>
      <table className="cal-grid" aria-label={label}>
        <thead>
          <tr>
            {WEEKDAY_INITIALS.map((initial, index) => (
              <th key={index} scope="col">
                {initial}
              </th>
            ))}
          </tr>
        </thead>
        <tbody suppressHydrationWarning>
          {monthGrid(year, month).map((week) => (
            <tr key={week[0]?.iso}>
              {week.map((day) => {
                const isToday = day.iso === todayIso;
                const mark = byDay.get(day.iso);
                const classes = ['cal-day', !day.inMonth && 'cal-out', isToday && 'cal-today', mark && 'cal-marked', mark && MARK_CLASS[mark.tone]]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <td key={day.iso}>
                    {mark?.href ? (
                      <Link
                        href={mark.href}
                        className={classes}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={`${day.day}${mark.label ? `: ${mark.label}` : ''}`}
                        title={mark.label}
                      >
                        {day.day}
                      </Link>
                    ) : (
                      <span className={classes} aria-current={isToday ? 'date' : undefined}>
                        {day.day}
                        {mark?.label && <span className="sr-only">: {mark.label}</span>}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
