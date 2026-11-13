import type {
  SubscriptionDirection,
  SubscriptionPeriod,
  SubscriptionResponse,
  SubscriptionStatus,
} from '@iconweave/contracts';
import type { schema } from '@iconweave/database';
import { iso } from '../common/persistence.js';

export type SubscriptionRow = typeof schema.subscriptions.$inferSelect;

/** Abbonamento come lo restituisce l'API (usato anche dal dettaglio del contratto). */
export function toSubscriptionResponse(row: SubscriptionRow): SubscriptionResponse {
  return {
    id: row.id,
    direction: row.direction as SubscriptionDirection,
    clientId: row.clientId,
    supplierId: row.supplierId,
    contractId: row.contractId,
    serviceName: row.serviceName,
    period: row.period as SubscriptionPeriod,
    amount: row.amount,
    currency: row.currency,
    startsOn: row.startsOn,
    nextRenewalOn: row.nextRenewalOn,
    autoRenew: row.autoRenew,
    renewalNoticeDays: row.renewalNoticeDays,
    status: row.status as SubscriptionStatus,
    cancelledOn: row.cancelledOn,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}
