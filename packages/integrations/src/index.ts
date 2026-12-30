// Tool Gateway e servizi di governo: l'unico passaggio verso l'esterno.
// Connettori reali: Fatture in Cloud e Gmail, in sola lettura; Google Calendar, con scritture sul solo calendario
// dedicato alle scadenze; Telegram, solo invio di notifiche al proprietario (il bot non legge nulla). Estrazione del testo dai PDF non fidati in un processo
// isolato. PDF dell'offerta generato dal codice (`renderProposalPdf`, pdf-lib). Modelli: porta d'ingresso `ModelGateway` e adattatore Anthropic (nessun agente li usa ancora).
// Per le prove: `FakeProvider`, `FakeFattureInCloud`, `FakeGmail`, `FakeGoogleCalendar`, `FakeTelegram` e
// `FakeLLMProvider` in `@iconweave/integrations/testing`.
export * from './agent-task-emails.js';
export * from './approval-presentation.js';
export * from './approvals.js';
export * from './delegations.js';
export * from './documents/bank-csv.js';
export * from './documents/bank-xlsx.js';
export * from './documents/camt053.js';
export * from './documents/proposal-pdf.js';
export * from './emergency-stop.js';
export * from './errors.js';
export * from './fatture-in-cloud/index.js';
export * from './gmail/index.js';
export * from './google-calendar/index.js';
export * from './llm/index.js';
export * from './network-failure.js';
export * from './pdf/extract.js';
export * from './policy-service.js';
export * from './preview.js';
export * from './reconciliation.js';
export * from './telegram/index.js';
export { currentPolicy, type Executor, type GovernorContext, loadContext } from './store.js';
export * from './tool-gateway.js';
export * from './tool-provider.js';
