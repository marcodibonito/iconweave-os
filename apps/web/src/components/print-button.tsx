'use client';

// Pulsante «Stampa il verbale»: apre la stampa del browser. Non stampato (`@media print` lo nasconde).
import { buttonClass } from './ui';

export function PrintButton({ label = 'Stampa il verbale' }: { label?: string }) {
  return (
    <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => window.print()}>
      {label}
    </button>
  );
}
