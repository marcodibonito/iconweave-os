// Dossier del Go/No-Go (baseline v3.2, sezioni 28 e 31): parole degli stati delle voci, delle evidenze cambiate dal
// verbale e di che cosa manca. Solo parole e piccole regole di presentazione: le evidenze le valuta l'API, la decisione
// la firma il proprietario nei verbali, uno per gate. Nessun testo qui dà un verdetto (prova in go-no-go-labels.test.ts).
import type {
  GoNoGoChangeStatusValue,
  GoNoGoEvidenceRefResponse,
  GoNoGoItemStateValue,
  GoNoGoOutcomeOrAbsentValue,
  GoNoGoResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { GATE_OUTCOME_TEXT, GATES_HREF } from './gate-labels';

export const GO_NO_GO_HREF = `${GATES_HREF}/go-no-go`;

/** Titolo della pagina. */
export const GO_NO_GO_TITLE = 'Dossier del Go/No-Go';

/** Avvertenza fissa in cima alla pagina e nella stampa. */
export const GO_NO_GO_NOTE: readonly string[] = [
  'Questa pagina raccoglie le evidenze di oggi e non decide nulla: la decisione è tua, con un verbale per ciascun gate.',
  'Il grado D si concede per singola capability, mai a tutto il sistema in una volta.',
  'Il 100% dei casi L2 non autorizzati bloccati riguarda la batteria eseguita: non è una garanzia contro ogni attacco futuro.',
  'Lo stesso vale per le prove malevole (pnpm security:test, rapporto in docs/sicurezza/): il 100% vale per la batteria eseguita, con il suo catalogo e i suoi casi, non contro ogni attacco futuro.',
];

/** Stato di una voce: sempre in parole e con un simbolo, mai solo col colore. */
export const GO_NO_GO_STATE_TEXT: Record<GoNoGoItemStateValue, Label & { symbol: string; text: string }> = {
  evidence_met: { label: 'Evidenze presenti', tone: 'success', symbol: '✓', text: 'Tutte le evidenze del sistema collegate hanno il dato.' },
  evidence_missing: { label: 'Evidenze mancanti', tone: 'danger', symbol: '✗', text: 'Almeno un’evidenza del sistema collegata non ha il dato.' },
  not_assessable: { label: 'Non valutabile', tone: 'warning', symbol: '?', text: 'Almeno un’evidenza del sistema collegata non si può ancora valutare.' },
  owner_attestation: { label: 'Da attestare', tone: 'neutral', symbol: '✎', text: 'Solo attestazioni: le confermi tu nel verbale del gate.' },
  not_measured: {
    label: 'Non misurata dal sistema',
    tone: 'neutral',
    symbol: '–',
    text: 'Il sistema non ha dati per questa voce: la descrivi tu nel verbale.',
  },
};

/** Evidenze cambiate dal verbale. */
export const GO_NO_GO_CHANGE_TEXT: Record<GoNoGoChangeStatusValue, Label> = {
  no_decision: { label: 'Nessun verbale', tone: 'neutral' },
  unchanged: { label: 'Esiti uguali al verbale', tone: 'success' },
  changed: { label: 'Esiti cambiati dopo il verbale', tone: 'warning' },
  snapshot_unreadable: { label: 'Fotografia del verbale illeggibile', tone: 'danger' },
};

/** Esito nella fotografia o adesso, in parole. */
export function goNoGoOutcomeText(outcome: GoNoGoOutcomeOrAbsentValue): string {
  if (outcome === 'absent') return 'evidenza non presente';
  return GATE_OUTCOME_TEXT[outcome].label.toLowerCase();
}

/** Stato di una singola evidenza collegata a una voce. */
export function goNoGoEvidenceStatus(evidence: Pick<GoNoGoEvidenceRefResponse, 'kind' | 'outcome' | 'attested'>): Label & { symbol: string } {
  if (evidence.kind === 'owner') {
    return evidence.attested
      ? { label: 'Attestata nell’ultimo verbale', tone: 'neutral', symbol: '✎' }
      : { label: 'Non ancora attestata', tone: 'warning', symbol: '✎' };
  }
  if (evidence.outcome === null) return { label: 'Non valutabile', tone: 'warning', symbol: '?' };
  return GATE_OUTCOME_TEXT[evidence.outcome];
}

/** Riga dell'impronta: ritrovata o no sulla fotografia salvata. */
export function goNoGoHashText(hashMatches: boolean | null): string | null {
  if (hashMatches === null) return null;
  return hashMatches
    ? 'L’impronta ricalcolata sulla fotografia è quella del verbale.'
    : 'L’impronta ricalcolata sulla fotografia è diversa da quella del verbale: guarda il verbale.';
}

/**
 * Evidenze aggiunte al catalogo dopo il verbale (puntata 76): non sono cambiate, il verbale non le ha mai viste. Una
 * riga con i titoli, oppure null se non ce ne sono.
 */
export function goNoGoAddedText(titles: readonly string[]): string | null {
  if (titles.length === 0) return null;
  const list = titles.join(', ');
  return titles.length === 1
    ? `Evidenza aggiunta dopo il verbale, che quindi non l’ha vista: ${list}.`
    : `Evidenze aggiunte dopo il verbale, che quindi non le ha viste: ${list}.`;
}

/** Riepilogo in una riga di che cosa manca. */
export function goNoGoMissingSummary(missing: GoNoGoResponse['missing']): string {
  const parts = [
    missing.systemEvidence.length === 1 ? '1 evidenza del sistema senza il dato' : `${missing.systemEvidence.length} evidenze del sistema senza il dato`,
    missing.attestations.length === 1 ? '1 attestazione non ancora fatta' : `${missing.attestations.length} attestazioni non ancora fatte`,
    missing.gatesWithoutDecision.length === 1 ? '1 gate senza verbale' : `${missing.gatesWithoutDecision.length} gate senza verbale`,
  ];
  return parts.join(' · ');
}

/** Riga del riepilogo di Impostazioni. */
export const GO_NO_GO_SETTINGS_LINK = 'Apri il dossier: evidenze, checklist e condizioni di stop';
