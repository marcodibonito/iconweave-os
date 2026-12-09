// A chi appartiene una chiamata a un modello (puntata 76, migrazione 0067), in parole: un rapporto degli agenti, una
// riga di un confronto tra modelli, nessuno. Il dato lo dà l'API (`attribution`); qui solo testi e rimandi.
import type { ModelCallAttribution, ModelCallAttributionKind } from '@iconweave/contracts';

export interface CallAttributionView {
  kind: ModelCallAttributionKind;
  /** Testo breve, per la tabella. */
  label: string;
  /** Rimando alla pagina del rapporto o del confronto; null per «Nessuno». */
  href: string | null;
  /** Spiegazione per la scheda della chiamata. */
  text: string;
}

/** Etichette del filtro `?attribuzione=` dell'elenco delle chiamate. */
export const CALL_ATTRIBUTION_FILTER_TEXT: Readonly<Record<ModelCallAttributionKind, string>> = {
  report: 'A un rapporto',
  comparison: 'A un confronto',
  none: 'A nessuno',
};

export const CALL_ATTRIBUTION_NONE_TEXT =
  'Questa chiamata non appartiene a nessun rapporto né a nessun confronto: il suo costo non è attribuito a un compito. Dal 9/12/2026 ogni chiamata nasce collegata; senza collegamento restano le chiamate di prima, di rapporti interrotti che non le elencavano, e quelle fatte fuori dai rapporti.';

export function callAttributionView(attribution: ModelCallAttribution, taskLabel: string | null = null): CallAttributionView {
  switch (attribution.kind) {
    case 'report':
      return {
        kind: 'report',
        label: taskLabel ? `Rapporto · ${taskLabel}` : 'Rapporto',
        href: `/rapporti/${encodeURIComponent(attribution.reportId)}`,
        text: 'Chiamata fatta per un rapporto degli agenti: il suo costo conta nel costo del rapporto, anche se il rapporto si è interrotto.',
      };
    case 'comparison':
      return {
        kind: 'comparison',
        label: 'Confronto tra modelli',
        href: `/impostazioni/modelli/confronto/${encodeURIComponent(attribution.comparisonId)}`,
        text: 'Chiamata fatta per un confronto tra modelli: il suo costo conta nel tetto del confronto.',
      };
    case 'none':
      return { kind: 'none', label: 'Nessuno', href: null, text: CALL_ATTRIBUTION_NONE_TEXT };
  }
}
