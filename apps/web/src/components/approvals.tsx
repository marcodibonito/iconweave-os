// Componenti dei consensi sulle azioni L2: stato in parole, contenuto esatto campo per campo, impronta intera, storia.
// Il payload, la risorsa, i destinatari e i motivi vengono da un agente o da un input: sono DATI. Si mostrano sempre
// come testo semplice: React rende i figli come testo, qui non si usa dangerouslySetInnerHTML, nessun valore diventa
// un collegamento (nemmeno un indirizzo web o di posta) e nessun markup viene interpretato. Provato in
// approvals.test.tsx.
import type { ApprovalResponse, AuditEventResponse } from '@iconweave/contracts';
import type { ComponentProps } from 'react';
import { approvalSituation, type PayloadNode, payloadTree, type SituationInput } from '../lib/approval-labels';
import { formatDateTime } from '../lib/format';
import { ACTOR_KIND, AUDIT_KIND } from '../lib/governance-labels';
import { CopyButton } from './copy-button';
import { ActionForm, FormActions, SubmitButton } from './form';
import { OutcomePill, RuleText } from './governance';
import { Pill } from './ui';

/** Testo che viene da un agente o da un input: testo semplice, a capo dove serve, mai un collegamento. */
export function PlainText({ value }: { value: string }) {
  return value === '' ? <span className="approval-empty">(testo vuoto)</span> : <span className="approval-text">{value}</span>;
}

/**
 * Situazione di una richiesta nell'elenco, con le stesse parole della scheda (`approvalSituation`). Con `withReason`,
 * sotto l'etichetta il motivo per cui un consenso dato non è partito.
 */
export function ApprovalStatePill({ approval, withReason = false }: { approval: SituationInput; withReason?: boolean }) {
  const situation = approvalSituation(approval);
  const pill = <Pill tone={situation.tone}>{situation.label}</Pill>;
  if (!withReason || !situation.reason) return pill;
  return (
    <>
      {pill}
      <span className="gov-when-kind">{situation.reason}</span>
    </>
  );
}

/**
 * «Riprova l'esecuzione» di un consenso dato, non scaduto e non usato (la pagina lo mostra solo quando l'API lo
 * consente, e l'API ricontrolla). Non è una nuova approvazione: la versione letta va all'API, che riaccoda il lavoro.
 */
export function ApprovalRequeue({
  approval,
  action,
}: {
  approval: Pick<ApprovalResponse, 'version' | 'expiresAt'>;
  action: ComponentProps<typeof ActionForm>['action'];
}) {
  return (
    <div className="ui-steps">
      <p className="card-note">
        Riprova l&apos;esecuzione rimette in coda lo stesso lavoro: non è una nuova approvazione e il consenso non cambia (stessa
        impronta, stessa scadenza{approval.expiresAt ? `, valido fino al ${formatDateTime(approval.expiresAt)}` : ''}). Il Governor
        rivaluta l&apos;azione con la policy, i permessi e l&apos;arresto di emergenza del momento: se il motivo del blocco c&apos;è
        ancora, l&apos;azione non partirà e il consenso resterà da usare. Il rilancio resta nell&apos;audit.
      </p>
      <ActionForm
        action={action}
        spec="approvalRequeue"
        label="Riprova l'esecuzione"
        confirm={{
          title: "Riprovi l'esecuzione?",
          message:
            "Il lavoro torna in coda e il worker lo riprende: il Governor rivaluta l'azione e, se il motivo del blocco è stato tolto, l'azione parte una sola volta con questo consenso.",
          confirmLabel: 'Riprova',
        }}
      >
        <input type="hidden" name="expectedVersion" value={String(approval.version)} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…" variant="secondary">
            Riprova l&apos;esecuzione
          </SubmitButton>
        </FormActions>
      </ActionForm>
    </div>
  );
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
