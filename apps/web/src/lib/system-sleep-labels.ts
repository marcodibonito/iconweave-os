import type { Label } from './crm-labels';

// Esecuzioni interrotte dal sonno del computer (puntata 107): importazioni, letture della posta, sincronizzazioni del
// calendario e backup. Il worker gira su un portatile che dorme: un errore passeggero mentre dormiva non dice nulla sul
// servizio, non conta tra i tentativi e non avvisa. Qui le parole, uguali in tutte le pagine.

/** Codice d'esito (uguale in `import_runs`, `mail_runs`, `calendar_sync_runs` e `backup_runs`). */
export const SYSTEM_SLEPT_CODE = 'SYSTEM_SLEPT';

/** Frase per le esecuzioni pianificate (e il codice in sé). */
export const SYSTEM_SLEPT_TEXT = 'Interrotta dal sonno del computer: si riprova da sola appena il computer è sveglio.';

/** Frase per un'esecuzione chiesta a mano: nessuno la riprova al posto del proprietario. */
export const SYSTEM_SLEPT_MANUAL_TEXT = 'Interrotta dal sonno del computer: chiedila di nuovo quando il computer è sveglio.';

/** Stato mostrato al posto di «non riuscita»: neutro, non è un guasto. */
export const SYSTEM_SLEPT_STATUS: Label = { label: 'Interrotta dal sonno', tone: 'neutral' };

/** Il codice dice che il computer dormiva. */
export const isSystemSlept = (code: string | null | undefined): boolean => code === SYSTEM_SLEPT_CODE;

/** Frase secondo chi l'aveva chiesta (`manual` a mano; ogni altra origine si riprova da sola). */
export const systemSleptText = (trigger: string | null | undefined): string =>
  trigger === 'manual' ? SYSTEM_SLEPT_MANUAL_TEXT : SYSTEM_SLEPT_TEXT;
