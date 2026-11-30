// Indicatore degli aggiornamenti in tempo reale (puntata 63) nei suoi stati, con dati dimostrativi: collegamento in
// corso, in tempo reale, novità in attesa (pulsante) e collegamento interrotto con la riserva ogni 30 secondi. Nessun
// flusso aperto: l'anteprima dello stile non chiama l'API.
'use client';

import { LiveStatusView } from '../../components/live-updates';
import { Card } from '../../components/ui';
import type { IndicatorState } from '../../lib/live-updates';

const STATES: readonly IndicatorState[] = ['connecting', 'live', 'pending', 'broken'];

export function LiveStatusPreview() {
  return (
    <Card title="Aggiornamenti in tempo reale: indicatore (demo)" className="span-12">
      <p className="card-note">
        L’indicatore sta nell’intestazione di ogni pagina riservata. Sul telefono mostra la forma breve; il testo intero resta
        per i lettori di schermo.
      </p>
      <ul className="live-status-demo">
        {STATES.map((state) => (
          <li key={state}>
            <LiveStatusView state={state} onRefresh={() => undefined} />
          </li>
        ))}
      </ul>
    </Card>
  );
}
