import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import type { ConnectionsResponse } from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ConnectionsService } from './connections.service.js';

/** `GET /connections`: quali collegamenti hanno le credenziali rifiutate (puntata 97). Nessun parametro nell'indirizzo. */
@Controller('connections')
@UseGuards(OwnerSessionGuard)
export class ConnectionsController {
  constructor(@Inject(ConnectionsService) private readonly service: ConnectionsService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext): Promise<ConnectionsResponse> {
    return this.service.list(owner);
  }
}
