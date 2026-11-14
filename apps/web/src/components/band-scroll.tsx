'use client';

// Contenitore che scorre in orizzontale dentro di sé (fascia dei mesi sugli schermi stretti) e, a ogni cambio della
// voce scelta, la porta al centro della vista senza far scorrere la pagina. Senza JavaScript la fascia resta usabile:
// scorre a mano.
import { type ReactNode, useEffect, useRef } from 'react';

export function BandScroll({ selectedKey, className, children }: { selectedKey: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    const current = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !current || box.scrollWidth <= box.clientWidth) return;
    const left = current.offsetLeft - (box.clientWidth - current.offsetWidth) / 2;
    box.scrollLeft = Math.max(0, left);
  }, [selectedKey]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
