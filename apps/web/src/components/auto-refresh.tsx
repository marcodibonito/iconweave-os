'use client';

// Rilettura della pagina a intervalli (router.refresh), senza librerie. Dalla puntata 63 le pagine si aggiornano con
// gli eventi in tempo reale (components/live-updates.tsx) e questa resta solo come riserva: la usa la struttura quando
// il collegamento è interrotto, ogni 30 secondi, con `onTick` che passa dalle stesse attese di chi sta scrivendo.
// Si ferma da sé quando `active` torna falso; in una scheda nascosta non fa nulla.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function AutoRefresh({ active, intervalMs = 4000, onTick }: { active: boolean; intervalMs?: number; onTick?: () => void }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      // In una scheda nascosta non serve: riprende quando torna visibile.
      if (document.visibilityState !== 'visible') return;
      if (onTick) onTick();
      else router.refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs, onTick, router]);
  return null;
}
