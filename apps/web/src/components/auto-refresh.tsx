'use client';

// Aggiornamento semplice della pagina mentre qualcosa è in corso (per esempio un'importazione): ogni pochi secondi
// la pagina rilegge i dati dal server (router.refresh), senza librerie. Si ferma da sé quando `active` torna falso.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function AutoRefresh({ active, intervalMs = 4000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      // In una scheda nascosta non serve: riprende quando torna visibile.
      if (document.visibilityState === 'visible') router.refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs, router]);
  return null;
}
