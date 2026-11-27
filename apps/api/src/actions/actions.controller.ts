import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  type ActionDetailResponse,
  type ActionListQuery,
  actionListQuerySchema,
  type ActionReconcileRequest,
  actionReconcileSchema,
  type ActionResponse,
  type ListResponse,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { ActionsService } from './actions.service.js';

/**
 * Azioni logiche (baseline sezione 15): stato e risultato, nessuna nuova esecuzione. L'azienda viene dalla sessione;
 * `{id}` è l'azione logica codificata nell'indirizzo (forma controllata, al più 200 caratteri; altrimenti 404).
 */
@Controller('actions')
@UseGuards(OwnerSessionGuard)
export class ActionsController {
  constructor(@Inject(ActionsService) private readonly actions: ActionsService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Query({ schema: actionListQuerySchema }) query: ActionListQuery): Promise<ListResponse<ActionResponse>> {
    return this.actions.list(owner, query);
  }

  @Get(':id')
  detail(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<ActionDetailResponse> {
    return this.actions.detail(owner, id);
  }

  /**
   * Verifica presso il fornitore di un esito incerto: la accoda con la riconciliazione di sempre (`requestVerification`),
   * la esegue il worker. Non riesegue l'effetto e non crea chiavi nuove; ammessa anche con l'arresto di emergenza.
   */
  @Post(':id/reconcile')
  @HttpCode(202)
  reconcile(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: actionReconcileSchema }) _body: ActionReconcileRequest,
  ): Promise<ActionDetailResponse> {
    return this.actions.reconcile(owner, id);
  }
}
