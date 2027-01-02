// Codice comune puro: livelli di rischio, registro delle operazioni, JSON canonico e hash, regole dello scadenzario
// e delle provvigioni, regole della posta (lettura e invio), del calendario, delle notifiche Telegram e della scelta del
// modello per agente (classe dei dati, regione calcolata, decisione sulla chiamata, costo stimato), del tetto di spesa
// dei modelli (costo massimo, prenotazione, mese e giorno a Roma, soglie) e della pianificazione dei rapporti degli
// agenti (turno dovuto, prossima esecuzione, stima della spesa del mese) e del confronto tra modelli (voce scelta, ordine
// cieco, tetto del confronto) e della qualificazione dei lead (dominio, casella generica, ragione sociale normalizzata) e del contenuto delle offerte
// (importo di riga e totale in centesimi esatti) e del margine di un'offerta (giornate stimate per costo giornaliero) e del
// costo dei risultati degli agenti confrontato con il lavoro manuale e del ciclo di vita delle iniziative e del loro diario (totale speso e residuo) e delle evidenze dei gate G1–G5 (mostrate, mai decise) e degli estratti conto CAMT.053 (IBAN, saldi, movimenti e chiave di deduplica) e dei profili di lettura degli estratti CSV ed Excel (anche il rapporto delle attività PayPal) e dei giroconti tra conti e della registrazione di incassi, pagamenti e storni su Fatture in Cloud (rata aperta, data, conto, elenco delle rate con una sola rata cambiata) e dell'elenco unico delle spese (fatture ricevute, uscite classificate, spese a mano, senza doppioni) e del bilancio gestionale (competenza, cassa, saldi a fine mese, crediti e debiti aperti) e dei confini dei permessi degli agenti (risorse e destinatari senza vincoli). Nessuna dipendenza da framework, database, rete o LLM.
export * from './access-boundary-rules.js';
export * from './agent-cost-rules.js';
export * from './agent-task-rules.js';
export * from './agent-task-closure-rules.js';
export * from './agent-task-question-rules.js';
export * from './agent-overview-rules.js';
export * from './backup-rules.js';
export * from './bank-file-profile-rules.js';
export * from './budget-rules.js';
export * from './calendar-rules.js';
export * from './camt053-rules.js';
export * from './canonical.js';
export * from './commission-rules.js';
export * from './comparison-rules.js';
export * from './deadline-rules.js';
export * from './decision-cap-rules.js';
export * from './expense-rules.js';
export * from './expense-group-rules.js';
export * from './fic-payment-rules.js';
export * from './finance-rules.js';
export * from './gate-rules.js';
export * from './go-no-go-rules.js';
export * from './iban-rules.js';
export * from './initiative-dossier-rules.js';
export * from './initiative-journal-rules.js';
export * from './initiative-rules.js';
export * from './internal-transfer-rules.js';
export * from './lead-rules.js';
export * from './management-accounts-rules.js';
export * from './levels.js';
export * from './mail-rules.js';
export * from './margin-rules.js';
export * from './model-rules.js';
export * from './model-timing-rules.js';
export * from './model-call-interruption-rules.js';
export * from './interrupted-work-rules.js';
export * from './worker-status-rules.js';
export * from './connection-rules.js';
export * from './scheduled-read-rules.js';
export * from './system-presence-rules.js';
export * from './bank-coverage-rules.js';
export * from './fic-contact-rules.js';
export * from './notification-rules.js';
export * from './operations.js';
export * from './outcome-rules.js';
export * from './payment-match-rules.js';
export * from './outbound-mail-rules.js';
export * from './proposal-mail-rules.js';
export * from './proposal-pdf-rules.js';
export * from './proposal-rules.js';
export * from './report-schedule-rules.js';
export * from './weekly-review-rules.js';
export * from './retention-rules.js';
export * from './load-test-rules.js';
export * from './security-test-rules.js';
export * from './test-database-rules.js';
export * from './delegation-rules.js';
export * from './report-spending-rules.js';
export * from './commercial-chain-rules.js';
export * from './task-proposal-rules.js';
