// Fascia «dati letti da tempo» (puntata 101): in cima alle pagine che mostrano dati importati. Avvisa e basta, non blocca
// nulla. Server Component, solo testo e un rimando.
import type { ConnectionsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { type DataAgeArea, dataAgeNotice } from '../lib/data-age-labels';

export function DataAgeBanner({
  connections,
  area,
  renewalShown = false,
}: {
  connections: ConnectionsResponse | null;
  area: DataAgeArea;
  /** Vero dove c'è già la fascia «da rinnovare»: per lo stesso collegamento ne resta una. */
  renewalShown?: boolean;
}) {
  const notice = dataAgeNotice(connections, area, { renewalShown });
  if (notice === null) return null;
  return (
    <section className="conn-banner conn-banner-aged" aria-label="Dati letti da tempo">
      <p>
        <strong>{notice.lines.join('. ')}</strong>: {notice.missing} <Link href={notice.href}>{notice.label}</Link>
      </p>
    </section>
  );
}
