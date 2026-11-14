'use client';

import { zonedParts } from '../lib/calendar';
import { greetingFor } from '../lib/greeting';
import { useNow } from './use-now';

/**
 * Saluto grande della Home, su due righe come nel riferimento: il saluto dell'ora italiana con il nome del proprietario
 * (se l'API lo dà) e una domanda sulla giornata. Server e browser calcolano l'ora nello stesso fuso; a cavallo
 * dell'ora il saluto può differire, per questo l'elemento ignora l'avviso di idratazione.
 */
export function HomeGreeting({ name }: { name: string }) {
  const parts = zonedParts(useNow());
  const greeting = greetingFor(parts.hour);
  return (
    <h1 className="home-greeting">
      <span suppressHydrationWarning>{name ? `${greeting}, ${name}!` : `${greeting}!`}</span>
      <span>Che cosa c&apos;è da fare oggi?</span>
    </h1>
  );
}
