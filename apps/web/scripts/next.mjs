// Avvia la CLI di Next.js (dev, build, start) dopo aver caricato il .env della radice:
// PORT e API_URL devono esserci prima che Next.js avvii il server e legga next.config.ts.
import { loadRootEnv } from './root-env.mjs';

loadRootEnv();
await import('next/dist/bin/next');
