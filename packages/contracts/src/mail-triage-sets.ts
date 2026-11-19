// Insiemi chiusi dello smistamento della posta del CMO che servono anche agli schemi della posta (`mail.ts`): un modulo
// foglia, senza dipendenze, così `mail.ts` non importa `mail-triage.ts` (che dipende dai rapporti degli agenti) e non
// nasce un ciclo di import. `mail-triage.ts` li riesporta.

/** Etichette ammesse nello smistamento della posta: insieme chiuso (le stesse del caso del confronto tra modelli). */
export const MAIL_TRIAGE_LABELS = ['richiesta_offerta', 'supporto_tecnico', 'amministrazione', 'candidatura', 'spam', 'altro'] as const;
export type MailTriageLabel = (typeof MAIL_TRIAGE_LABELS)[number];

/** Quanto il modello è sicuro dell'etichetta (le stesse parole del caso del confronto). */
export const MAIL_TRIAGE_CONFIDENCES = ['alta', 'media', 'bassa'] as const;
export type MailTriageConfidence = (typeof MAIL_TRIAGE_CONFIDENCES)[number];

/**
 * Filtro dei candidati per smistamento (`?triage=`), sull'ultimo smistamento: un'etichetta (completato con quella
 * etichetta), `pending` (in coda o in corso), `none` (mai smistato, oppure l'ultimo non è riuscito: quelli che il lotto
 * prenderebbe).
 */
export const MAIL_TRIAGE_FILTERS = [...MAIL_TRIAGE_LABELS, 'none', 'pending'] as const;
export type MailTriageFilter = (typeof MAIL_TRIAGE_FILTERS)[number];
