// CSV del bilancio gestionale (puntata 60): tramite verso `GET /management-accounts/export.csv`, con il cookie di sessione
// inoltrato. Nessuna logica di dominio, nessuna cache, solo GET (regole in lib/csv-proxy.ts). Il proxy chiede la sessione
// come per ogni pagina riservata; l'API la verifica e legge solo i dati dell'azienda della sessione.
import { apiWithSession } from '../../../lib/api';
import { csvProxyResponse, managementCsvRequest } from '../../../lib/csv-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const path = managementCsvRequest(new URL(request.url).searchParams);
  const response = await apiWithSession(path, { method: 'GET' }).catch(() => null);
  return csvProxyResponse(response, new URL('/login', request.url));
}
