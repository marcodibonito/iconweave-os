// PDF allegato a un'email in uscita (puntata 40): tramite verso `GET /outbound-emails/{id}/attachment`, con il cookie
// di sessione inoltrato. Nessuna logica di dominio, nessuna cache, solo GET (regole in lib/pdf-proxy.ts). Il proxy
// chiede la sessione come per ogni pagina riservata; l'API la verifica e risponde 404 per un'altra azienda.
import { apiWithSession } from '../../../../../lib/api';
import { attachmentRequest, pdfNotFound, pdfProxyResponse } from '../../../../../lib/pdf-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const upstream = attachmentRequest(id);
  if (!upstream) return pdfNotFound();
  const response = await apiWithSession(upstream.path, upstream.init).catch(() => null);
  return pdfProxyResponse(response, new URL('/login', request.url));
}
