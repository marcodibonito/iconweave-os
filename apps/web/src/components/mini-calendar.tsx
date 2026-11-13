'use client';

import { useState } from 'react';
import { isoDate, monthGrid, monthLabel, shiftMonth, WEEKDAY_INITIALS, zonedParts } from '../lib/calendar';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import { useNow } from './use-now';

/**
 * Mese con il giorno di oggi evidenziato e frecce per cambiare mese.
 * `marked` sono le date ISO con un evento (punto viola sotto il giorno): oggi solo nell'anteprima.
 */
export function MiniCalendar({ marked = [] }: { marked?: readonly string[] }) {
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
                const classes = ['cal-day', !day.inMonth && 'cal-out', isToday && 'cal-today', marked.includes(day.iso) && 'cal-marked']
                  .filter(Boolean)
                  .join(' ');
                return (
                  <td key={day.iso}>
                    <span className={classes} aria-current={isToday ? 'date' : undefined}>
                      {day.day}
                    </span>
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
