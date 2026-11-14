'use client';

// Pulsante che copia un testo (per esempio l'impronta di un payload) negli appunti. Se il browser non lo permette,
// lo dice: il testo resta comunque visibile e selezionabile accanto al pulsante.
import { useState } from 'react';

export function CopyButton({ value, label = 'Copia' }: { value: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
  }

  return (
    <span className="ui-copy">
      <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={copy}>
        {label}
      </button>
      <span className="ui-copy-status" role="status">
        {state === 'done' ? 'Copiata negli appunti.' : state === 'failed' ? 'Copia non riuscita: selezionala e copiala a mano.' : ''}
      </span>
    </span>
  );
}
