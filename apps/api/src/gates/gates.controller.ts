import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  gateDecisionCreateSchema,
  type GateDecisionDetailResponse,
  type GateDecisionResponse,
  type GateDecisionsQuery,
  gateDecisionsQuerySchema,
  type GateDetailResponse,
  type GateListResponse,
  type GoNoGoResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseBody } from '../models/model-view.js';
import { GatesService } from './gates.service.js';

/**
 * Gate G1–G5 (baseline sezione 28), riservati al proprietario: evidenze valutate a ogni lettura e verbali firmati dal
 * proprietario, in sola aggiunta. Nessuna cancellazione, nessun effetto su policy, capability, budget o autonomia.
 */
@Controller('gates')
@UseGuards(OwnerSessionGuard)
export class GatesController {
  constructor(@Inject(GatesService) private readonly gates: GatesService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext): Promise<GateListResponse> {
    return this.gates.list(owner);
  }

  /** Dossier del Go/No-Go: prima di `:gateKey`, che altrimenti prenderebbe «go-no-go» come gate (404). */
  @Get('go-no-go')
  goNoGo(@CurrentOwner() owner: OwnerContext): Promise<GoNoGoResponse> {
    return this.gates.goNoGo(owner);
  }

  @Get(':gateKey')
  detail(@CurrentOwner() owner: OwnerContext, @Param('gateKey') gateKey: string): Promise<GateDetailResponse> {
    return this.gates.detail(owner, gateKey);
  }

  @Get(':gateKey/decisions')
  decisions(
    @CurrentOwner() owner: OwnerContext,
    @Param('gateKey') gateKey: string,
    @Query({ schema: gateDecisionsQuerySchema }) query: GateDecisionsQuery,
  ): Promise<ListResponse<GateDecisionResponse>> {
    return this.gates.decisions(owner, gateKey, query);
  }

  @Get(':gateKey/decisions/:id')
  decision(@CurrentOwner() owner: OwnerContext, @Param('gateKey') gateKey: string, @Param('id') id: string): Promise<GateDecisionDetailResponse> {
    return this.gates.decision(owner, gateKey, id);
  }

  /** Nuovo verbale (`expectedVersion`): forma 400 col campo, coerenza 422 col campo, versione 409. */
  @Post(':gateKey/decisions')
  create(@CurrentOwner() owner: OwnerContext, @Param('gateKey') gateKey: string, @Body() body: unknown): Promise<GateDecisionDetailResponse> {
    return this.gates.create(owner, gateKey, parseBody(gateDecisionCreateSchema, body));
  }
}
