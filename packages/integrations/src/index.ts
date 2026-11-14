// Tool Gateway e servizi di governo: l'unico passaggio verso l'esterno.
// Connettori reali: Fatture in Cloud e Gmail, in sola lettura; Google Calendar, con scritture sul solo calendario
// dedicato alle scadenze. Estrazione del testo dai PDF non fidati in un processo
// isolato. Per le prove: `FakeProvider`, `FakeFattureInCloud`, `FakeGmail` e `FakeGoogleCalendar` in
// `@iconweave/integrations/testing`.
export * from './approvals.js';
export * from './emergency-stop.js';
export * from './errors.js';
export * from './fatture-in-cloud/index.js';
export * from './gmail/index.js';
export * from './google-calendar/index.js';
export * from './pdf/extract.js';
export * from './policy-service.js';
export * from './reconciliation.js';
export { currentPolicy, type Executor, type GovernorContext, loadContext } from './store.js';
export * from './tool-gateway.js';
export * from './tool-provider.js';
