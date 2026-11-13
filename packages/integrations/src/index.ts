// Tool Gateway e servizi di governo: l'unico passaggio verso l'esterno.
// Nessun connettore reale è collegato: per le prove c'è `FakeProvider` in `@iconweave/integrations/testing`.
export * from './emergency-stop.js';
export * from './errors.js';
export * from './policy-service.js';
export { currentPolicy, type Executor, type GovernorContext, loadContext } from './store.js';
export * from './tool-gateway.js';
export * from './tool-provider.js';
