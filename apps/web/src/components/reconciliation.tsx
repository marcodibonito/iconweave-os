// Riconciliazione di un'azione incerta: storia in parole, prova della chiusura a mano, segnale «da oltre 24 ore».
// Ciò che il proprietario ha scritto come prova e le prove dei fornitori sono DATI: si mostrano solo come testo
// semplice, senza markup interpretato né collegamenti attivi (React rende i figli come testo, qui non si usa
// dangerouslySetInnerHTML). Provato in reconciliation.test.tsx.
import type { AuditEventResponse, LedgerReconciliationResponse } from '@iconweave/contracts';
import { formatDateTime } from '../lib/format';
import { ACTOR_KIND, AUDIT_KIND } from '../lib/governance-labels';
import { MANUAL_OUTCOME, OVERDUE_LABEL, reconciliationEventText, VERIFICATION_OUTCOME } from '../lib/reconciliation-labels';
import { PlainText } from './approvals';
import { JsonBlock } from './governance';
import { DataList, Pill } from './ui';

/** Segnale per l'elenco: incerta da oltre 24 ore (calcolato dall'API). */
export function OverduePill({ reconciliation }: { reconciliation: Pick<LedgerReconciliationResponse, 'overdue'> }) {
  return reconciliation.overdue ? <Pill tone="danger">{OVERDUE_LABEL}</Pill> : null;
}

/** Esito dell'ultima verifica presso il fornitore. */
export function VerificationPill({ reconciliation }: { reconciliation: Pick<LedgerReconciliationResponse, 'lastVerification'> }) {
  const last = reconciliation.lastVerification;
  if (!last) return null;
  const info = VERIFICATION_OUTCOME[last.outcome];
  return <Pill tone={info.tone}>{info.label}</Pill>;
}

/** Prova della chiusura a mano: chi, quando, che cosa ha controllato, riferimento o come si evita un secondo effetto. */
export function ManualProof({ manual }: { manual: NonNullable<LedgerReconciliationResponse['manual']> }) {
  return (
    <DataList
      items={[
        { label: 'Esito dichiarato', value: `${MANUAL_OUTCOME[manual.outcome].label} (${MANUAL_OUTCOME[manual.outcome].status.toLowerCase()})` },
        { label: 'Deciso il', value: formatDateTime(manual.decidedAt) },
        { label: 'Deciso da', value: <code className="gov-code">{manual.decidedBy}</code> },
        { label: 'Che cosa è stato controllato e dove', value: <PlainText value={manual.checked} /> },
        { label: "Riferimento dell'effetto", value: manual.remoteReference === null ? null : <PlainText value={manual.remoteReference} /> },
        {
          label: 'Come si evita un secondo effetto',
          value: manual.duplicatePrevention === null ? null : <PlainText value={manual.duplicatePrevention} />,
        },
      ]}
    />
  );
}

/** Storia dell'esito incerto, dal più vecchio: ingresso, richieste di verifica, verifiche con la prova, chiusura. */
export function ReconciliationHistory({ history }: { history: readonly AuditEventResponse[] }) {
  if (history.length === 0) return <p className="gov-empty">Nessun evento: questa azione non è mai stata incerta.</p>;
  return (
    <ol className="approval-history">
      {history.map((event) => {
        const evidence = event.details?.evidence ?? null;
        return (
          <li key={event.id} className="approval-event">
            <div className="approval-event-head">
              <strong>{AUDIT_KIND[event.kind] ?? event.kind}</strong>
              <span className="approval-event-when">{formatDateTime(event.createdAt)}</span>
            </div>
            <p className="approval-event-who">{ACTOR_KIND[event.actorKind] ?? event.actorKind}</p>
            <p className="approval-event-reason">{reconciliationEventText(event)}</p>
            {event.reason && (
              <p className="approval-event-reason">
                <PlainText value={event.reason} />
              </p>
            )}
            {evidence !== null && typeof evidence === 'object' && (
              <details className="approval-raw">
                <summary>Prova registrata, come testo</summary>
                <JsonBlock value={evidence} label="Prova registrata" />
              </details>
            )}
          </li>
        );
      })}
    </ol>
  );
}
