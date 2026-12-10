import { Inject, Injectable } from '@nestjs/common';
import {
  AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE,
  AGENT_REPORT_NOT_COMPLETED,
  type CeoClaimReviewListQuery,
  type CeoClaimReviewListResponse,
  type CeoClaimReviewResponse,
  matchesCeoClaimFilter,
} from '@iconweave/contracts';
import { GATE_CEO_CLAIMS_DAYS } from '@iconweave/core';
import { CEO_CLAIM_READ_TRANSACTION, readCeoClaimReviewIn, readCeoClaimReviewsIn } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const REPORT_NOT_FOUND = 'Rapporto non trovato.';
const NOT_CEO = 'Il riscontro dell’audit riguarda solo i rapporti del CEO.';
const NOT_COMPLETED = 'Il riscontro riguarda solo un rapporto completato: questo non ha un testo da riscontrare.';

/**
 * Riscontro dell'audit sulle affermazioni del CEO (puntata 79): sola lettura, calcolato a ogni richiesta e mai salvato,
 * in una transazione `repeatable read, read only`. Scheda ed elenco usano la stessa regola dell'evidenza dei gate.
 */
@Injectable()
export class ClaimReviewsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** I rapporti della finestra dell'evidenza; il filtro e la pagina si applicano dopo il calcolo, i conteggi sono di tutti. */
  async list(owner: OwnerContext, query: CeoClaimReviewListQuery): Promise<CeoClaimReviewListResponse> {
    const now = this.clock.now();
    const reviews = await this.database.db.transaction(
      (tx) => readCeoClaimReviewsIn(tx, { organizationId: owner.organizationId, now }),
      CEO_CLAIM_READ_TRANSACTION,
    );
    const { outcome } = query;
    const filtered = outcome === undefined ? reviews.items : reviews.items.filter((item) => matchesCeoClaimFilter(outcome, item));
    return {
      items: filtered.slice(query.offset, query.offset + query.limit),
      total: filtered.length,
      limit: query.limit,
      offset: query.offset,
      days: GATE_CEO_CLAIMS_DAYS,
      since: reviews.since,
      counts: reviews.counts,
    };
  }

  async get(owner: OwnerContext, id: string): Promise<CeoClaimReviewResponse> {
    if (!isUuid(id)) throw notFound(REPORT_NOT_FOUND);
    const result = await this.database.db.transaction(
      (tx) => readCeoClaimReviewIn(tx, { organizationId: owner.organizationId, reportId: id }),
      CEO_CLAIM_READ_TRANSACTION,
    );
    switch (result.kind) {
      case 'ok':
        return result.review;
      case 'not_found':
        throw notFound(REPORT_NOT_FOUND);
      case 'not_ceo':
        throw new DomainError(AGENT_REPORT_CLAIM_REVIEW_NOT_APPLICABLE, NOT_CEO);
      case 'not_completed':
        throw new DomainError(AGENT_REPORT_NOT_COMPLETED, NOT_COMPLETED, undefined, undefined, undefined, { status: result.status });
    }
  }
}
