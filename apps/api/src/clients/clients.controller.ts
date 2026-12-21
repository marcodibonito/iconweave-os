import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ClientCreate,
  clientCreateSchema,
  type ClientDetailResponse,
  type ClientListQuery,
  clientListQuerySchema,
  type ClientResponse,
  type ClientUpdate,
  clientUpdateSchema,
  type ContactCreate,
  contactCreateSchema,
  type ContactResponse,
  type ContactUpdate,
  contactUpdateSchema,
  type FicEmailChoice,
  ficEmailChoiceSchema,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ClientsService } from './clients.service.js';

/** Clienti e referenti, riservati al proprietario. Nessuna cancellazione: un cliente si disattiva con lo stato. */
@Controller('clients')
@UseGuards(OwnerSessionGuard)
export class ClientsController {
  constructor(@Inject(ClientsService) private readonly clients: ClientsService) {}

  @Get()
  list(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: clientListQuerySchema }) query: ClientListQuery,
  ): Promise<ListResponse<ClientResponse>> {
    return this.clients.list(owner, query);
  }

  @Post()
  create(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: clientCreateSchema }) body: ClientCreate,
  ): Promise<ClientResponse> {
    return this.clients.create(owner, body);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ClientDetailResponse> {
    return this.clients.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: clientUpdateSchema }) body: ClientUpdate,
  ): Promise<ClientResponse> {
    return this.clients.update(owner, id, body);
  }

  @Post(':id/fic-email')
  @HttpCode(200)
  chooseFicEmail(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: ficEmailChoiceSchema }) body: FicEmailChoice,
  ): Promise<ClientDetailResponse> {
    return this.clients.chooseFicEmail(owner, id, body);
  }

  @Post(':id/contacts')
  addContact(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: contactCreateSchema }) body: ContactCreate,
  ): Promise<ContactResponse> {
    return this.clients.addContact(owner, id, body);
  }

  @Patch(':id/contacts/:contactId')
  updateContact(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Param('contactId') contactId: string,
    @Body({ schema: contactUpdateSchema }) body: ContactUpdate,
  ): Promise<ContactResponse> {
    return this.clients.updateContact(owner, id, contactId, body);
  }
}
