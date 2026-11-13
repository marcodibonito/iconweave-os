import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type AgentResponse,
  type AuditEventResponse,
  type AuditListQuery,
  auditListQuerySchema,
  type EmergencyStopRequest,
  type EmergencyStopResponse,
  emergencyStopSchema,
  type LedgerEntryResponse,
  type LedgerListQuery,
  ledgerListQuerySchema,
  type ListResponse,
  type PolicyChangeRequest,
  policyChangeSchema,
  type PolicyHistoryQuery,
  policyHistoryQuerySchema,
  type PolicyResponse,
  type PolicyVersionResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { GovernanceService } from './governance.service.js';

/** Arresto di emergenza: solo il proprietario con sessione attiva (secondo fattore superato), sempre con motivo. */
@Controller('company/emergency-stop')
@UseGuards(OwnerSessionGuard)
export class EmergencyStopController {
  constructor(@Inject(GovernanceService) private readonly governance: GovernanceService) {}

  @Get()
  state(@CurrentOwner() owner: OwnerContext): Promise<EmergencyStopResponse> {
    return this.governance.emergencyStop(owner);
  }

  /** Attiva l'arresto: il Governor nega tutto tranne la notifica Telegram. Non annulla le chiamate in volo. */
  @Post()
  @HttpCode(200)
  activate(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: emergencyStopSchema }) body: EmergencyStopRequest,
  ): Promise<EmergencyStopResponse> {
    return this.governance.setEmergencyStop(owner, true, body.reason);
  }

  /** Ripresa: decisione del proprietario, registrata con motivo; la risposta riporta gli esiti ancora incerti. */
  @Post('resume')
  @HttpCode(200)
  resume(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: emergencyStopSchema }) body: EmergencyStopRequest,
  ): Promise<EmergencyStopResponse> {
    return this.governance.setEmergencyStop(owner, false, body.reason);
  }
}

/** Policy a versioni: lettura, storia, modifica con versione attesa. */
@Controller('policy')
@UseGuards(OwnerSessionGuard)
export class PolicyController {
  constructor(@Inject(GovernanceService) private readonly governance: GovernanceService) {}

  @Get()
  current(@CurrentOwner() owner: OwnerContext): Promise<PolicyResponse> {
    return this.governance.policy(owner);
  }

  @Get('versions')
  versions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: policyHistoryQuerySchema }) query: PolicyHistoryQuery,
  ): Promise<ListResponse<PolicyVersionResponse>> {
    return this.governance.policyHistory(owner, query);
  }

  @Post('changes')
  change(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: policyChangeSchema }) body: PolicyChangeRequest,
  ): Promise<PolicyVersionResponse> {
    return this.governance.changePolicy(owner, body);
  }
}

/** Registro degli agenti, audit e ledger: sola lettura. */
@Controller()
@UseGuards(OwnerSessionGuard)
export class GovernanceReadController {
  constructor(@Inject(GovernanceService) private readonly governance: GovernanceService) {}

  @Get('agents')
  agents(@CurrentOwner() owner: OwnerContext): Promise<ListResponse<AgentResponse>> {
    return this.governance.agents(owner);
  }

  @Get('audit-events')
  audit(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: auditListQuerySchema }) query: AuditListQuery,
  ): Promise<ListResponse<AuditEventResponse>> {
    return this.governance.auditEvents(owner, query);
  }

  @Get('ledger')
  ledger(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: ledgerListQuerySchema }) query: LedgerListQuery,
  ): Promise<ListResponse<LedgerEntryResponse>> {
    return this.governance.ledger(owner, query);
  }

  @Get('ledger/:id')
  ledgerEntry(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<LedgerEntryResponse> {
    return this.governance.ledgerEntry(owner, id);
  }
}
