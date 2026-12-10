// Deleghe a gradi (Impostazioni · Deleghe, puntata 80): che cosa una delega non fa mai, i quattro gradi con i gate
// richiesti, la delega in vigore con usato e residuo come arrivano dall'API, i compiti fermi da prendere in carico e gli
// usi. Nessuno stato ricavato qui; i titoli dei compiti, scritti da un modello, sono testo semplice. Provato in
// delegations.test.tsx e mostrato con dati dimostrativi in /anteprima-stile.
import type {
  DelegationActivityResponse,
  DelegationGateResponse,
  DelegationsResponse,
  DelegationStateResponse,
  DelegationUseResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { AGENT_TASK_STATUS, agentTaskHref, DELEGATION_ANCHOR } from '../lib/agent-task-labels';
import { delegationHoldText, delegationUseText } from '../lib/delegation-codes';
import {
  AFTER_REVOKE_NOTE,
  agentsText,
  delegationAgentName,
  DELEGATION_NEVER,
  DELEGATION_SIGNING_NOTE,
  delegationState,
  delegationStateText,
  gateStateLabel,
  type Grade,
  GRADE_TEXT,
  gradeState,
  grantBlockedText,
  REACTIVATE_CONFIRM,
  reactivateBlockedText,
  REVOKE_CONFIRM,
  selfStopText,
  stopDistanceText,
  SUSPEND_CONFIRM,
  USE_OUTCOME,
} from '../lib/delegation-labels';
import { countLabel, formatDateTime } from '../lib/format';
import { gateHref } from '../lib/gate-labels';
import { centsText } from '../lib/governance-labels';
import { DelegationGrantForm, DelegationUpdateForm } from './delegation-forms';
import { ActionForm, DialogButton, DialogCancel, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';
import { buttonClass, DataList, Pill } from './ui';

export interface DelegationActions {
  update: ServerFormAction;
  suspend: ServerFormAction;
  reactivate: ServerFormAction;
  revoke: ServerFormAction;
}

export function DelegationNever() {
  return (
    <>
      <ul className="em-steps">
        {DELEGATION_NEVER.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="card-note">{DELEGATION_SIGNING_NOTE}</p>
    </>
  );
}

function GateLine({ gate }: { gate: DelegationGateResponse }) {
  const state = gateStateLabel(gate);
  return (
    <li>
      <Link href={gateHref(gate.gateKey)} className="ui-row-link">
        Gate {gate.gateKey}
      </Link>{' '}
      <Pill tone={state.tone}>{state.label}</Pill>
    </li>
  );
}

function GradeItem({ grade, state, gates }: { grade: Grade; state: { label: string; tone: Parameters<typeof Pill>[0]['tone'] }; gates: readonly DelegationGateResponse[] }) {
  const text = GRADE_TEXT[grade];
  return (
    <li className="report-finding delegation-grade">
      <span className="report-finding-head">
        <strong>
          Grado {grade} · {text.title}
        </strong>
        <Pill tone={state.tone}>{state.label}</Pill>
      </span>
      <span>{text.text}</span>
      {gates.length > 0 && (
        <ul className="delegation-gates" aria-label={`Gate richiesti dal grado ${grade}`}>
          {gates.map((gate) => (
            <GateLine key={gate.gateKey} gate={gate} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** I quattro gradi: A sempre attivo, B con lo stato vero, C e D non realizzati e senza comandi. */
export function DelegationGrades({ overview }: { overview: DelegationsResponse }) {
  return (
    <ul className="report-findings" aria-label="Gradi di autonomia del CEO">
      <GradeItem grade="A" state={{ label: 'Sempre attivo', tone: 'success' }} gates={[]} />
      {overview.activities.map((activity) => (
        <GradeItem
          key={activity.key}
          grade={activity.grade}
          state={gradeState(
            activity,
            overview.delegations.find((item) => item.activity === activity.key),
          )}
          gates={activity.gates}
        />
      ))}
    </ul>
  );
}

/** Concessione: il modulo, oppure il pulsante spento con il motivo e i rimandi ai gate. */
export function DelegationGrantPanel({ overview, activity, action }: { overview: DelegationsResponse; activity: DelegationActivityResponse; action: ServerFormAction }) {
  const blocked = grantBlockedText(overview, activity);
  if (blocked === null) {
    return (
      <>
        {overview.emergencyStop && <p className="card-note">L’arresto di emergenza è attivo: puoi concedere la delega, ma nessuno la usa finché non riprendi.</p>}
        <DelegationGrantForm key={overview.policyVersion} overview={overview} activity={activity} action={action} />
      </>
    );
  }
  return (
    <>
      <button type="button" className={buttonClass('primary')} disabled aria-describedby="delegation-grant-blocked">
        Concedi la delega
      </button>
      <p id="delegation-grant-blocked" className="card-note">
        {blocked}
      </p>
      {!activity.gatesOk && (
        <ul className="delegation-gates" aria-label="Gate che mancano">
          {activity.gates
            .filter((gate) => gate.state !== 'ok')
            .map((gate) => (
              <GateLine key={gate.gateKey} gate={gate} />
            ))}
        </ul>
      )}
    </>
  );
}

function Hidden({ version, id }: { version: number; id: string }) {
  return (
    <>
      <input type="hidden" name="expectedVersion" value={String(version)} />
      <input type="hidden" name="delegationId" value={id} />
    </>
  );
}

/** Delega in vigore: stato col motivo, usato e residuo, distanza dall'arresto, scadenza e comandi. */
export function DelegationCurrent({ overview, delegation, actions }: { overview: DelegationsResponse; delegation: DelegationStateResponse; actions: DelegationActions }) {
  const state = delegationState(delegation);
  const { usage } = delegation;
  const activity = overview.activities.find((item) => item.key === delegation.activity);
  const reactivateBlocked = reactivateBlockedText(delegation, overview.evaluatedAt);
  const version = overview.policyVersion;
  return (
    <>
      <p className="delegation-state">
        <Pill tone={state.tone}>{state.label}</Pill> <span>{delegationStateText(delegation)}</span>
      </p>
      {delegation.suspension && (
        <p className="report-plain">
          Sospesa il {formatDateTime(delegation.suspension.at)}: {delegation.suspension.reason}
        </p>
      )}
      {delegation.invalid !== null && <p className="card-note">{AFTER_REVOKE_NOTE}</p>}
      <DataList
        items={[
          { label: 'Che cosa può fare', value: `${GRADE_TEXT[delegation.grade].title} (grado ${delegation.grade})` },
          { label: 'Per gli agenti', value: agentsText(delegation.targetAgents) },
          { label: 'Oggi', value: `${countLabel(usage.openedToday, 'compito aperto', 'compiti aperti')} su ${delegation.maxPerDay}; ne restano ${usage.remainingToday}` },
          { label: 'Tetto per compito', value: centsText(delegation.maxCostCentsPerTask) },
          { label: 'Plafond', value: `${centsText(usage.committedCents)} impegnati su ${centsText(delegation.plafondCents)}; restano ${centsText(usage.residualCents)}` },
          { label: 'Compiti aperti in tutto', value: String(usage.opened) },
          { label: 'Regola di arresto', value: stopDistanceText(delegation) },
          { label: 'Battito', value: delegation.heartbeatAllowed ? 'Ammesso: può spendere su quei compiti senza altre conferme' : 'Non ammesso: aspetta la tua presa in carico' },
          { label: 'Concessa il', value: formatDateTime(delegation.grantedAt) },
          { label: 'Vale fino al', value: `${formatDateTime(delegation.expiresAt)}.${delegation.invalid === null ? selfStopText(delegation.expiresAt, activity?.gates ?? []) : ''}` },
        ]}
      />
      <div className="ui-button-row">
        {delegation.suspension === null ? (
          <DialogButton label="Sospendi" title={SUSPEND_CONFIRM.title} description={SUSPEND_CONFIRM.message}>
            <ActionForm action={actions.suspend} spec="delegationSuspend" label="Sospendi la delega">
              <Hidden version={version} id={delegation.id} />
              <TextAreaField name="reason" label="Motivo" required rows={2} maxLength={1000} />
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">{SUSPEND_CONFIRM.confirmLabel}</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        ) : reactivateBlocked === null ? (
          <DialogButton label="Riattiva" variant="primary" title={REACTIVATE_CONFIRM.title} description={REACTIVATE_CONFIRM.message}>
            <ActionForm action={actions.reactivate} spec="delegationReactivate" label="Riattiva la delega">
              <Hidden version={version} id={delegation.id} />
              <TextAreaField name="reason" label="Motivo" required rows={2} maxLength={1000} />
              <TextAreaField name="evidence" label="Evidenze" required rows={3} maxLength={4000} hint="Su che cosa ti basi: riattivare allenta la policy." />
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">{REACTIVATE_CONFIRM.confirmLabel}</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        ) : (
          <button type="button" className={buttonClass('secondary', 'sm')} disabled aria-describedby={`reactivate-${delegation.id}`}>
            Riattiva
          </button>
        )}
        {activity && (
          <DialogButton label="Modifica" title="Modifica la delega" description="Restringere chiede solo il motivo; allargare anche le evidenze e i verbali dei gate validi.">
            <DelegationUpdateForm overview={overview} delegation={delegation} activity={activity} action={actions.update} />
          </DialogButton>
        )}
        <DialogButton label="Revoca" variant="danger" title={REVOKE_CONFIRM.title} description={REVOKE_CONFIRM.message}>
          <ActionForm action={actions.revoke} spec="delegationRevoke" label="Revoca la delega">
            <Hidden version={version} id={delegation.id} />
            <TextAreaField name="reason" label="Motivo" required rows={2} maxLength={1000} />
            <FormActions>
              <SubmitButton variant="danger" pendingLabel="Attendi…">
                {REVOKE_CONFIRM.confirmLabel}
              </SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
      {delegation.suspension !== null && reactivateBlocked !== null && (
        <p id={`reactivate-${delegation.id}`} className="card-note">
          Riattivazione spenta. {reactivateBlocked}
        </p>
      )}
    </>
  );
}

/** Compiti aperti con una delega che il battito non tocca: ognuno si prende in carico dalla sua scheda. */
export function DelegationHeldTasks({ held }: { held: DelegationsResponse['heldTasks'] }) {
  if (held.count === 0) return <p className="card-note">Nessun compito aperto dal CEO è fermo.</p>;
  return (
    <>
      <p className="card-note">
        Sono aperti, ma il battito non li tocca: dalla scheda di ognuno puoi prenderlo in carico, oppure annullarlo.
        {held.count > held.items.length && ` Qui i ${held.items.length} più recenti di ${held.count}.`}
      </p>
      <ul className="report-findings" aria-label="Compiti fermi da prendere in carico">
        {held.items.map((task) => {
          const hold = delegationHoldText(task.hold);
          return (
            <li key={task.id} className="report-finding">
              <span className="report-finding-head">
                <Link href={`${agentTaskHref(task.id)}#${DELEGATION_ANCHOR}`} className="ui-row-link">
                  {task.title}
                </Link>
                <span className="ui-item-detail">
                  {delegationAgentName(task.agentKey)} · aperto il {formatDateTime(task.usedAt)}
                </span>
              </span>
              <span>{hold.text}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Usi della delega, dal più recente: ogni compito proposto mentre c'era una delega, aperto o no. */
export function DelegationUsesTable({ items }: { items: readonly DelegationUseResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table delegation-table">
      <table className="ui-table">
        <caption className="sr-only">Usi delle deleghe, dal più recente</caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Compito</th>
            <th scope="col">Agente</th>
            <th scope="col">Esito</th>
            <th scope="col" className="ui-num">
              Impegnato
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((use) => {
            const outcome = USE_OUTCOME[use.outcome];
            const code = delegationUseText(use.code);
            const status = Object.hasOwn(AGENT_TASK_STATUS, use.task.status) ? AGENT_TASK_STATUS[use.task.status as keyof typeof AGENT_TASK_STATUS].label : use.task.status;
            return (
              <tr key={use.id}>
                <td data-label="Quando">{formatDateTime(use.usedAt)}</td>
                <td data-label="Compito" className="ui-cell-item">
                  <span>
                    <Link href={agentTaskHref(use.task.id)} className="ui-row-link">
                      {use.task.title}
                    </Link>
                    <span className="ui-cell-detail">
                      Adesso: {status.toLowerCase()}
                      {use.takenOverAt && `, preso in carico il ${formatDateTime(use.takenOverAt)}`}
                    </span>
                  </span>
                </td>
                <td data-label="Agente">{delegationAgentName(use.targetAgentKey)}</td>
                <td data-label="Esito">
                  <span>
                    <Pill tone={outcome.tone}>{use.outcome === 'denied' ? `${outcome.label}: ${code.label.toLowerCase()}` : outcome.label}</Pill>
                    <span className="ui-cell-detail">{code.text}</span>
                  </span>
                </td>
                <td data-label="Impegnato" className="ui-num">
                  {use.outcome === 'allowed' ? centsText(use.committedCents) : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
