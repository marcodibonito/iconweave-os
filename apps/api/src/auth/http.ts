import type { OwnerContext } from './auth.service.js';

/** Parte della richiesta HTTP usata dall'accesso (Express sotto NestJS). */
export interface HttpRequest {
  headers: { cookie?: string | undefined };
  owner?: OwnerContext;
}

/** Parte della risposta HTTP usata dall'accesso. */
export interface HttpResponse {
  setHeader(name: string, value: string | string[]): unknown;
}
