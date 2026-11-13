import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import { AuthService, type OwnerContext } from './auth.service.js';
import type { HttpRequest } from './http.js';
import { readCookie, SESSION_COOKIE } from './session-cookie.js';

/**
 * Guardia degli indirizzi riservati: passa solo una sessione attiva e non scaduta.
 * Una sessione in attesa del secondo fattore non autorizza nulla.
 */
@Injectable()
export class OwnerSessionGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    request.owner = await this.auth.authenticate(readCookie(request.headers.cookie, SESSION_COOKIE));
    return true;
  }
}

/** Il proprietario autenticato dalla guardia. */
export const CurrentOwner = createParamDecorator((_data: unknown, context: ExecutionContext): OwnerContext => {
  const owner = context.switchToHttp().getRequest<HttpRequest>().owner;
  if (!owner) throw new Error('CurrentOwner usato senza OwnerSessionGuard');
  return owner;
});
