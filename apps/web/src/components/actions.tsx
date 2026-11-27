// Componenti delle azioni logiche (Impostazioni · Azioni): stato in parole, tabella dell'elenco con le incerte
// evidenziate, scheda con riepilogo, storia in parole, payload esatto e rimandi. Payload, risorsa, motivi e testi dei
// controlli vengono da un agente o da un servizio: sono DATI, mostrati come testo semplice (React li rende come testo,
// nessun `dangerouslySetInnerHTML`, nessun valore diventa un collegamento). Lo stato lo compone l'API. Provato in
// actions.test.tsx e mostrato con dati dimostrativi in /anteprima-stile.
import type { ActionDetailResponse, ActionHistoryItem, ActionResponse, ActionState } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  ACTION_PHASE,
  ACTION_STATE,
  ACTION_VERIFICATION_BLOCK,
  actionEventText,
  actionSubjectLink,
  effectText,
  isUncertainAction,
} from '../lib/action-labels';
import { approvalSituation } from '../lib/approval-labels';
import { formatDateTime } from '../lib/format';
import { ACTOR_KIND, AUDIT_KIND, LEDGER_STATUS, preconditionText } from '../lib/governance-labels';
import { HashView, PayloadView, PlainText } from './approvals';
import { JsonBlock, LevelPill, OperationName, OutcomePill, RuleText } from './governance';
import { OverduePill, VerificationPill } from './reconciliation';
import { Card, type Column, DataList, DataTable, Notice, Pill } from './ui';

export const ACTIONS_BASE = '/impostazioni/azioni';

/** Indirizzo della scheda: l'azione logica codificata (può contenere `:`). */
export const actionHref = (logicalActionId: string): string => `${ACTIONS_BASE}/${encodeURIComponent(logicalActionId)}`;

export function ActionStatePill({ state }: { state: ActionState }) {
  const info = ACTION_STATE[state];
  return (
    <span title={info.text}>
      <Pill tone={info.tone}>{info.label}</Pill>
    </span>
  );
}

const rowClass = (action: ActionResponse): string | undefined =>
  isUncertainAction(action.state) ? (action.reconciliation?.overdue ? 'gov-row-overdue' : 'gov-row-uncertain') : undefined;

const COLUMNS: ReadonlyArray<Column<ActionResponse>> = [
  {
    header: 'Quando',
    primary: true,
    cell: (action) => (
      <span className="gov-when">
        <Link href={actionHref(action.logicalActionId)}>{formatDateTime(action.startedAt)}</Link>
        <code className="gov-code">{action.logicalActionId}</code>
      </span>
    ),
  },
  {
    header: 'Stato',
    cell: (action) => (
      <span className="gov-status-cell">
        <ActionStatePill state={action.state} />
        {action.reconciliation && <OverduePill reconciliation={action.reconciliation} />}
        {action.state === 'denied' && action.lastDecision?.ruleCode && <span className="gov-when-kind">{action.lastDecision.ruleCode}</span>}
        {action.stoppedBy && <span className="gov-when-kind">{action.stoppedBy.code}</span>}
      </span>
    ),
  },
  { header: 'Operazione', cell: (action) => <OperationName type={action.operationType} /> },
  { header: 'Agente', cell: (action) => action.agentKey ?? '—' },
  { header: 'Livello', cell: (action) => (action.riskLevel ? <LevelPill level={action.riskLevel} /> : '—') },
  { header: 'Tipo', cell: (action) => effectText(action.effect) },
];

/** Elenco delle azioni: le incerte (in cima, dall'API) evidenziate, in rosso quelle da oltre 24 ore. */
export function ActionsTable({ items, caption }: { items: readonly ActionResponse[]; caption: string }) {
  return <DataTable rows={items} columns={COLUMNS} rowKey={(action) => action.logicalActionId} caption={caption} rowClassName={rowClass} />;
}

/** Storia dell'azione in parole, in ordine di tempo, con la fase di ogni evento. */
export function ActionHistory({ history }: { history: readonly ActionHistoryItem[] }) {
  if (history.length === 0) return <p className="gov-empty">Nessun evento d’audit per questa azione.</p>;
  return (
    <ol className="approval-history">
      {history.map((event) => {
        const said = actionEventText(event);
        return (
          <li key={event.id} className="approval-event">
            <div className="approval-event-head">
              <strong>{AUDIT_KIND[event.kind] ?? event.kind}</strong>
              {event.outcome && <OutcomePill outcome={event.outcome} />}
              <span className="approval-event-when">{formatDateTime(event.createdAt)}</span>
            </div>
            <p className="approval-event-who">
              {ACTION_PHASE[event.phase]} · {ACTOR_KIND[event.actorKind] ?? event.actorKind}
              {event.agentKey ? ` ${event.agentKey}` : ''}
              {event.policyVersion !== null ? ` · policy versione ${event.policyVersion}` : ''}
            </p>
            {said && <p className="approval-event-reason">{said}</p>}
            {event.kind === 'governor_decision' && event.ruleCode && <RuleText code={event.ruleCode} />}
            {event.reason && (
              <p className="approval-event-reason">
                <PlainText value={event.reason} />
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Perché l'azione non è partita (regola del Governor o controllo del dominio), se lo è. */
function WhyNotRun({ action }: { action: ActionDetailResponse }) {
  if (action.state === 'denied' && action.lastDecision) {
    return (
      <Notice tone="error">
        Negata dal Governor: <RuleText code={action.lastDecision.ruleCode} />
      </Notice>
    );
  }
  if (action.stoppedBy) {
    return (
      <Notice tone="info">
        Fermata da un controllo prima della prenotazione: {preconditionText(action.stoppedBy.code) ?? action.stoppedBy.code}{' '}
        <code className="gov-code">{action.stoppedBy.code}</code>
        {action.stoppedBy.reason && (
          <>
            {' '}
            (<PlainText value={action.stoppedBy.reason} />)
          </>
        )}
      </Notice>
    );
  }
  return null;
}

/**
 * La scheda di un'azione logica. `verification` è il comando «Verifica presso il fornitore» (la pagina passa il modulo
 * con la Server Action; l'anteprima un pulsante finto): si mostra solo quando l'API dice che è ammesso, altrimenti il
 * motivo in parole.
 */
export function ActionDetailView({ action, verification }: { action: ActionDetailResponse; verification: ReactNode }) {
  const state = ACTION_STATE[action.state];
  const subject = action.subject ? actionSubjectLink(action.subject) : null;
  const uncertain = isUncertainAction(action.state);
  return (
    <>
      <Notice tone={action.state === 'uncertain' ? 'error' : 'info'}>{state.text}</Notice>
      <WhyNotRun action={action} />
      <div className="grid">
        <Card
          title="Verifica presso il fornitore"
          className={uncertain ? 'span-12 gov-attention' : 'span-12'}
          action={
            action.reconciliation ? (
              <span className="ui-button-row">
                <OverduePill reconciliation={action.reconciliation} />
                <VerificationPill reconciliation={action.reconciliation} />
              </span>
            ) : undefined
          }
        >
          <p className="card-note">
            Il worker chiede al servizio esterno, tramite il Tool Gateway, se l&apos;effetto c&apos;è. È solo una lettura: l&apos;azione non si
            riesegue e non riceve una chiave nuova. Con la prova dell&apos;effetto risulta completata, con la prova dell&apos;assenza fallita; se
            la verifica non conclude resta incerta e la chiudi a mano dalla riga del registro. Funziona anche con l&apos;arresto di emergenza.
          </p>
          {action.verification.allowed ? (
            verification
          ) : (
            <p className="gov-empty">{action.verification.blockedBy ? ACTION_VERIFICATION_BLOCK[action.verification.blockedBy] : 'Non disponibile.'}</p>
          )}
        </Card>
        <Card title="Riepilogo" className="span-7">
          <DataList
            items={[
              { label: 'Stato', value: <ActionStatePill state={action.state} /> },
              { label: 'Operazione', value: <OperationName type={action.operationType} /> },
              { label: 'Tipo', value: effectText(action.effect) },
              { label: 'Livello', value: action.riskLevel ? <LevelPill level={action.riskLevel} /> : null },
              { label: 'Agente', value: action.agentKey },
              { label: 'Risorsa', value: action.resource && <PlainText value={action.resource} /> },
              { label: 'Policy applicata', value: action.policyVersion === null ? null : `Versione ${action.policyVersion}` },
              { label: 'Iniziata', value: formatDateTime(action.startedAt) },
              { label: 'Ultima attività', value: formatDateTime(action.lastActivityAt) },
            ]}
          />
        </Card>
        <Card title="Identità e rimandi" className="span-5">
          <DataList
            items={[
              { label: 'Azione logica', value: <code className="gov-code">{action.logicalActionId}</code> },
              { label: 'Impronta del payload', value: action.payloadHash && <HashView hash={action.payloadHash} /> },
              {
                label: 'Consenso del proprietario',
                value: action.approval && (
                  <Link href={`/approvazioni/${encodeURIComponent(action.approval.id)}`}>
                    {approvalSituation({
                      status: action.approval.status,
                      expiredByTime: action.approval.expiredByTime,
                      expiresAt: action.approval.expiresAt,
                      presentedAt: action.approval.presentedAt,
                      ledgerStatus: action.ledgerStatus,
                      lastEvaluation: null,
                      lastRequeuedAt: null,
                    }).label}
                  </Link>
                ),
              },
              {
                label: 'Riga del registro',
                value: action.ledger && (
                  <Link href={`/impostazioni/registro/${encodeURIComponent(action.ledger.id)}`}>{LEDGER_STATUS[action.ledger.status].label}</Link>
                ),
              },
              { label: 'Record collegato', value: subject && <Link href={subject.href}>{subject.label}</Link> },
              {
                label: 'Eventi dell’audit',
                value: action.ledger ? <Link href={`/impostazioni/audit?azione=${encodeURIComponent(action.ledger.id)}`}>Audit di questa riga</Link> : null,
              },
            ]}
          />
        </Card>
        <Card title="Payload" className="span-12">
          {action.payload === null ? (
            <p className="gov-empty">
              Il payload non c’è: l’azione non è arrivata né al registro né a una richiesta di consenso. L’audit conserva solo
              l’impronta.
            </p>
          ) : (
            <>
              <p className="card-note">
                Contenuto esatto {action.payloadSource === 'ledger' ? 'prenotato nel registro' : 'della richiesta di consenso'}, come testo
                semplice: indirizzi e collegamenti non sono attivi.
              </p>
              <PayloadView payload={action.payload} />
              <details className="approval-raw">
                <summary>Lo stesso contenuto in JSON</summary>
                <JsonBlock value={action.payload} label="Payload dell'azione in JSON" />
              </details>
            </>
          )}
        </Card>
        <Card title="Storia" className="span-12">
          <ActionHistory history={action.history} />
        </Card>
      </div>
    </>
  );
}
