// Parole delle email lette da Fatture in Cloud (puntata 102). Funzioni pure, provate in fic-email-labels.test.ts.
import { FIC_CONTACT_OPERATIONS, FIC_CONTACT_SCOPES, type FicConnectionResponse, type ImportWarningCode } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { operationLabel, ruleText } from './governance-labels';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Da dove viene l'email della scheda, o che cosa c'è in Fatture in Cloud se è un'altra o qui manca. Null: niente da dire. */
export function contactEmailNote(email: string | null, ficEmail: string | null): string | null {
  if (!ficEmail) return null;
  return email && same(email, ficEmail) ? 'da Fatture in Cloud' : `In Fatture in Cloud: ${ficEmail}`;
}

export const missingAddressTitle = (count: number): string =>
  count === 1
    ? '1 cliente con rate scadute non ha un indirizzo, né suo né del referente principale.'
    : `${count} clienti con rate scadute non hanno un indirizzo, né loro né del referente principale.`;

export interface ContactRead {
  operationType: string;
  label: string;
  scope: string;
  state: Label;
  /** Manca il permesso dell'agente. */
  toGrant: boolean;
  /** Perché l'ultima importazione completata non l'ha letto, o perché il Governor lo nega. */
  warning: string | null;
}

const NOT_READ: Record<string, ImportWarningCode> = {
  [FIC_CONTACT_OPERATIONS.clients]: 'CLIENT_EMAILS_NOT_READ',
  [FIC_CONTACT_OPERATIONS.suppliers]: 'SUPPLIER_EMAILS_NOT_READ',
};

export function contactReads(connection: Pick<FicConnectionResponse, 'optionalChecks' | 'lastRun'>): ContactRead[] {
  const last = connection.lastRun?.status === 'completed' ? connection.lastRun : null;
  return connection.optionalChecks.map((check) => {
    const toGrant = !check.allowed && check.ruleCode.startsWith('CAPABILITY_');
    const missed = last?.warnings.find((warning) => warning.code === NOT_READ[check.operationType]);
    const state: Label = toGrant
      ? { label: 'Da concedere', tone: 'neutral' }
      : !check.allowed
        ? { label: 'Negata adesso', tone: 'warning' }
        : missed
          ? { label: 'Concessa, non letta l’ultima volta', tone: 'warning' }
          : { label: 'Concessa', tone: 'success' };
    return {
      operationType: check.operationType,
      label: operationLabel(check.operationType),
      scope: FIC_CONTACT_SCOPES[check.operationType as keyof typeof FIC_CONTACT_SCOPES] ?? '',
      state,
      toGrant,
      warning: check.allowed ? (missed?.message ?? null) : toGrant ? null : (ruleText(check.ruleCode) ?? check.reason),
    };
  });
}
