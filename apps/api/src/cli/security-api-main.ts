import { parseSecurityApiEnv } from './security-api.js';

// Punto d'ingresso della parte API della batteria ostile (puntata 81), lanciato dal worker come processo figlio:
// `node apps/api/dist/cli/security-api-main.js`. Legge solo SECURITY_API_DATABASE_URL, SECURITY_API_PROFILE e
// SECURITY_API_SEED; l'ULTIMA (e unica) riga dell'uscita standard è il JSON del risultato. Sugli errori, sull'errore
// standard, solo il nome o il codice. Uscita 0 se il risultato c'è (anche con controlli falliti), 1 altrimenti.

const parsed = parseSecurityApiEnv({
  SECURITY_API_DATABASE_URL: process.env.SECURITY_API_DATABASE_URL,
  SECURITY_API_PROFILE: process.env.SECURITY_API_PROFILE,
  SECURITY_API_SEED: process.env.SECURITY_API_SEED,
});

if (!parsed.ok) {
  process.stderr.write(`Prova di sicurezza dell'API rifiutata: ${parsed.code}\n`);
  process.exit(1);
}

// Nulla sull'uscita standard tranne il risultato: le librerie che scrivono sulla console tacciono.
const silent = () => undefined;
console.log = silent;
console.info = silent;
console.debug = silent;
console.warn = silent;
console.error = silent;

try {
  const { runApiSecurityScenarios } = await import('../security/run-api-security.js');
  const result = await runApiSecurityScenarios(parsed.config);
  // Uscita esplicita dopo lo svuotamento: un collegamento rimasto aperto non deve tenere vivo il processo.
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(0));
} catch (error) {
  const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
  const label = typeof code === 'string' ? code : error instanceof Error ? error.name : 'UnknownError';
  process.stderr.write(`Prova di sicurezza dell'API non riuscita: ${label}\n`, () => process.exit(1));
}
