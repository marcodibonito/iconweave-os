'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { hashTargetId } from '../lib/report-task-card';
import { ChevronRightIcon } from './icons';

/**
 * Scheda bianca comprimibile (`<details>` nativo, come i permessi di Impostazioni · Agenti): la riga chiusa è il
 * `summary`, tutta cliccabile e raggiungibile da tastiera, con il titolo, la freccia decorativa che ruota e lo stato in
 * breve. `defaultOpen` la apre all'arrivo e ogni volta che diventa vero (per esempio un rapporto appena partito); chiuderla
 * resta una scelta di chi la guarda, anche quando la pagina si aggiorna da sola. Un'ancora dell'indirizzo che punta a un
 * elemento dentro la scheda, o alla scheda stessa (`id`), la apre (al caricamento e su `hashchange`).
 */
export function CollapsibleCard({
  title,
  status,
  defaultOpen = false,
  className,
  id,
  children,
}: {
  title: ReactNode;
  status?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  id?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [lastDefault, setLastDefault] = useState(defaultOpen);
  if (defaultOpen !== lastDefault) {
    setLastDefault(defaultOpen);
    if (defaultOpen) setOpen(true);
  }

  useEffect(() => {
    const reveal = () => {
      const targetId = hashTargetId(window.location.hash);
      const details = ref.current;
      if (targetId === null || details === null) return;
      const target = document.getElementById(targetId);
      if (target === null || !details.contains(target) || details.open) return;
      details.open = true;
      setOpen(true);
      target.scrollIntoView();
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);

  return (
    <details
      ref={ref}
      id={id}
      className={['ui-card', 'ui-collapsible-card', className].filter(Boolean).join(' ')}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="ui-collapsible-sum">
        <ChevronRightIcon className="ui-collapsible-arrow" size={20} />
        <h2 className="ui-card-title ui-collapsible-title">{title}</h2>
        {status !== undefined && <span className="ui-collapsible-status">{status}</span>}
      </summary>
      <div className="ui-collapsible-body">{children}</div>
    </details>
  );
}
