// Componenti dei consensi sulle azioni L2: stato in parole, contenuto esatto campo per campo, impronta intera, storia.
// Il payload, la risorsa, i destinatari e i motivi vengono da un agente o da un input: sono DATI. Si mostrano sempre
// come testo semplice: React rende i figli come testo, qui non si usa dangerouslySetInnerHTML, nessun valore diventa
// un collegamento (nemmeno un indirizzo web o di posta) e nessun markup viene interpretato. Provato in
// approvals.test.tsx.
import type { ApprovalResponse, AuditEventResponse } from '@iconweave/contracts';
import { approvalListState, type PayloadNode, payloadTree } from '../lib/approval-labels';
import { formatDateTime } from '../lib/format';
import { ACTOR_KIND, AUDIT_KIND } from '../lib/governance-labels';
import { CopyButton } from './copy-button';
import { OutcomePill, RuleText } from './governance';
import { Pill } from './ui';

/** Testo che viene da un agente o da un input: testo semplice, a capo dove serve, mai un collegamento. */
export function PlainText({ value }: { value: string }) {
  return value === '' ? <span className="approval-empty">(testo vuoto)</span> : <span className="approval-text">{value}</span>;
}

/** Stato di una richiesta nell'elenco (per un consenso usato l'esito è solo nella scheda). */
export function ApprovalStatePill({ approval }: { approval: Pick<ApprovalResponse, 'status' | 'expiredByTime'> }) {
  const state = approvalListState(approval);
  return <Pill tone={state.tone}>{state.label}</Pill>;
}

function PayloadValue({ node }: { node: PayloadNode }) {
  switch (node.kind) {
    case 'text':
      return <PlainText value={node.value} />;
    case 'number':
    case 'boolean':
      return <code className="gov-code approval-scalar">{node.value}</code>;
    case 'null':
      return <span className="approval-empty">null (vuoto)</span>;
    case 'list':
      return node.items.length === 0 ? (
        <span className="approval-empty">elenco vuoto</span>
      ) : (
        <ol className="approval-list">
          {node.items.map((item, index) => (
            // L'ordine è quello del payload e non cambia: l'indice è la chiave giusta.
            <li key={index}>
              <PayloadValue node={item} />
            </li>
          ))}
        </ol>
      );
    case 'object':
      return node.fields.length === 0 ? <span className="approval-empty">nessun campo</span> : <PayloadFields fields={node.fields} />;
  }
}

function PayloadFields({ fields }: { fields: Array<{ key: string; value: PayloadNode }> }) {
  return (
    <dl className="approval-fields">
      {fields.map((field) => (
        <div key={field.key} className="approval-field">
          <dt>
            <code className="gov-code">{field.key}</code>
          </dt>
          <dd>
            <PayloadValue node={field.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Il contenuto esatto che sarà eseguito, campo per campo, anche annidato, come testo semplice. */
export function PayloadView({ payload }: { payload: unknown }) {
  return (
    <div className="approval-payload" aria-label="Contenuto esatto dell'azione">
      <PayloadValue node={payloadTree(payload)} />
    </div>
  );
}

/** Impronta intera (64 caratteri esadecimali), selezionabile e copiabile. */
export function HashView({ hash }: { hash: string }) {
  return (
    <span className="approval-hash">
      <code className="gov-code">{hash}</code>
      <CopyButton value={hash} label="Copia l'impronta" />
    </span>
  );
}

/** Elenco di indirizzi o valori dati da un agente, come testo. */
export function TextValues({ values, none }: { values: readonly string[]; none: string }) {
  if (values.length === 0) return <>{none}</>;
  return (
    <ul className="gov-values">
      {values.map((value, index) => (
        <li key={`${index}:${value}`}>
          <PlainText value={value} />
        </li>
      ))}
    </ul>
  );
}

/** Storia della richiesta in parole, dal primo evento: chi, che cosa, regola del Governor, motivo. */
export function ApprovalHistory({ history }: { history: readonly AuditEventResponse[] }) {
  if (history.length === 0) return <p className="gov-empty">Nessun evento registrato per questa richiesta.</p>;
  return (
    <ol className="approval-history">
      {history.map((event) => (
        <li key={event.id} className="approval-event">
          <div className="approval-event-head">
            <strong>{AUDIT_KIND[event.kind] ?? event.kind}</strong>
            {event.outcome && <OutcomePill outcome={event.outcome} />}
            <span className="approval-event-when">{formatDateTime(event.createdAt)}</span>
          </div>
          <p className="approval-event-who">
            {ACTOR_KIND[event.actorKind] ?? event.actorKind}
            {event.agentKey ? ` ${event.agentKey}` : ''}
            {event.policyVersion !== null ? ` · policy versione ${event.policyVersion}` : ''}
          </p>
          {event.ruleCode && <RuleText code={event.ruleCode} />}
          {event.reason && (
            <p className="approval-event-reason">
              <PlainText value={event.reason} />
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
