// Anteprima del PDF di una versione dell'offerta (puntata 40): tramite verso `POST /outbound-emails/proposal-preview/pdf`
// (versione dal percorso, destinatario facoltativo dal parametro `destinatario`, convertiti nel corpo), con il cookie di
// sessione inoltrato. Non salva nulla; nessuna logica di dominio, nessuna cache, solo GET (regole in lib/pdf-proxy.ts).
import { apiWithSession } from '../../../../../../../../lib/api';
import { pdfNotFound, pdfProxyResponse, previewRequest } from '../../../../../../../../lib/pdf-proxy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; proposalId: string }> }): Promise<Response> {
  const { proposalId } = await params;
  const upstream = previewRequest(proposalId, new URL(request.url).searchParams);
  if (!upstream) return pdfNotFound();
  const response = await apiWithSession(upstream.path, upstream.init).catch(() => null);
  return pdfProxyResponse(response, new URL('/login', request.url));
}
