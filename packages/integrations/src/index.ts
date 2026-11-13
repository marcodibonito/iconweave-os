// Tool Gateway e servizi di governo: l'unico passaggio verso l'esterno.
// Primo connettore reale: Fatture in Cloud, in sola lettura. Per le prove: `FakeProvider` e `FakeFattureInCloud` in
// `@iconweave/integrations/testing`.
export * from './emergency-stop.js';
export * from './errors.js';
export * from './fatture-in-cloud/index.js';
export * from './policy-service.js';
export { currentPolicy, type Executor, type GovernorContext, loadContext } from './store.js';
export * from './tool-gateway.js';
export * from './tool-provider.js';
