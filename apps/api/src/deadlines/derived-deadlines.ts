// La scrittura ripetibile delle scadenze derivate sta in `@iconweave/database` (la usa anche il worker per le rate
// importate da Fatture in Cloud). Qui resta riesportata per i moduli dell'API.
export { closeDerivedDeadlines, type DerivedOrigin, type DerivedOriginTable, syncDerivedDeadline } from '@iconweave/database';
