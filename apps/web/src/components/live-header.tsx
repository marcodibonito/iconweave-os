'use client';

import type { ReactNode } from 'react';
import { dateLabel, timeLabel, zonedParts } from '../lib/calendar';
import { greetingFor } from '../lib/greeting';
import { useNow } from './use-now';

/**
 * Intestazione: saluto su due righe (cambia con l'ora italiana) e, a destra, ora grande e data.
 * Server e browser calcolano ora e data nello stesso fuso; a cavallo del minuto il testo può differire,
 * per questo gli elementi dell'ora ignorano l'avviso di idratazione.
 */
export function LiveHeader({ name, motto }: { name: string; motto: ReactNode }) {
  const now = useNow();
  const parts = zonedParts(now);
  return (
    <header className="shell-header">
      <div className="shell-greeting">
        <h1>
          <span suppressHydrationWarning>{greetingFor(parts.hour)},</span>
          <span className="shell-name">{name}</span>
        </h1>
        <p className="shell-motto">{motto}</p>
      </div>
      <div className="shell-clock">
        <time className="shell-time" dateTime={now.toISOString()} suppressHydrationWarning>
          {timeLabel(parts)}
        </time>
        <p className="shell-date" suppressHydrationWarning>
          {dateLabel(now)}
        </p>
      </div>
    </header>
  );
}

/** Riquadro calendario della barra in basso, con il giorno di oggi. */
export function TodayTile() {
  const now = useNow();
  return (
    <span className="dock-date" aria-hidden="true">
      <span className="dock-date-band" />
      <span className="dock-date-day" suppressHydrationWarning>
        {zonedParts(now).day}
      </span>
    </span>
  );
}
