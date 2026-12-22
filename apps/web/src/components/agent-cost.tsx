// Costo degli agenti confrontato con il lavoro manuale: tabella degli indicatori per compito e in tutto, giudizio del
// proprietario in breve e sua storia. Nessun calcolo qui: conteggi, tassi e importi arrivano dall'API e si scrivono con
// le parole di `lib/agent-cost-labels.ts`. La tabella segue `.ui-card-table` (a schede con le etichette sotto 56rem).
import type { AgentCostIndicatorsResponse, AgentCostResponse, AgentReportVerdictResponse } from '@iconweave/contracts';
import Link from 'next/link';
import {
  amountText,
  baselineSummary,
  differenceText,
  MANUAL_BASELINE_HREF,
  minutesText,
  rateText,
  verdictLabel,
} from '../lib/agent-cost-labels';
import { reportTask } from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import { eurText, interruptedCallsText } from '../lib/model-budget-labels';
import { Pill } from './ui';

export function VerdictPill({ verdict }: { verdict: AgentReportVerdictResponse | null }) {
  if (verdict === null) return <Pill tone="neutral">Non giudicato</Pill>;
  const label = verdictLabel(verdict.verdict);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Storia breve del giudizio, dal più recente: esito, nota come testo semplice, quando. */
export function VerdictHistory({ history }: { history: readonly AgentReportVerdictResponse[] }) {
  if (history.length === 0) return <p className="card-note">Non ancora giudicato.</p>;
  return (
    <ol className="report-findings">
      {history.map((item) => (
        <li key={item.id}>
          <VerdictPill verdict={item} /> <span className="ui-item-detail">versione {item.version}, {formatDateTime(item.decidedAt)}</span>
          {item.note !== null && <span className="report-plain"> — {item.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function Cells({ row }: { row: AgentCostIndicatorsResponse }) {
  return (
    <>
      <td data-label="Rapporti" className="ui-num">
        <span className="ui-cell-stack">
          <span>{row.requested.total} chiesti</span>
          <span className="ui-cell-detail">
            {row.completed} completati, {row.denied + row.failed} non riusciti o negati, {row.active} in corso
          </span>
        </span>
      </td>
      <td data-label="Giudicati" className="ui-num">
        <span className="ui-cell-stack">
          <span>{row.judged.total} giudicati</span>
          <span className="ui-cell-detail">
            {row.judged.accepted} accettati, {row.judged.rework} da rifare, {row.judged.rejected} scartati; {row.unjudged} non giudicati
          </span>
        </span>
      </td>
      <td data-label="Accettati">{rateText(row.acceptanceRate)}</td>
      <td data-label="Da rifare">{rateText(row.reworkRate)}</td>
      <td data-label="Costo dell’agente" className="ui-num">
        <span className="ui-cell-stack">
          <span>{eurText(row.chargedEur)} addebitati</span>
          <span className="ui-cell-detail">
            {eurText(row.reservedEur)} ancora prenotati, {row.calls} chiamate
          </span>
          {interruptedCallsText(row) && <span className="ui-cell-detail">{interruptedCallsText(row)}</span>}
        </span>
      </td>
      <td data-label="Costo per accettato">{amountText(row.costPerAccepted)}</td>
      <td data-label="Lavoro manuale">
        <span className="ui-cell-stack">
          <span>{minutesText(row.manualMinutes)}</span>
          <span className="ui-cell-detail">{amountText(row.manualCostTotal)}</span>
        </span>
      </td>
      <td data-label="Manuale per risultato">{amountText(row.manualCostPerResult)}</td>
      <td data-label="Differenza stimata per accettato">{differenceText(row.differencePerAccepted)}</td>
      <td data-label="Interventi" className="ui-num">
        <span className="ui-cell-stack">
          <span>{row.ownerInterventions.manualRequests} richieste a mano</span>
          <span className="ui-cell-detail">{row.ownerInterventions.verdictsGiven} giudizi dati</span>
        </span>
      </td>
    </>
  );
}

/** Indicatori del periodo: una riga per compito e la riga del totale. */
export function AgentCostTable({ costs }: { costs: AgentCostResponse }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Costo degli agenti e lavoro manuale per compito, con il totale del periodo</caption>
        <thead>
          <tr>
            <th scope="col">Compito</th>
            <th scope="col" className="ui-num">
              Rapporti
            </th>
            <th scope="col" className="ui-num">
              Giudicati
            </th>
            <th scope="col">Accettati</th>
            <th scope="col">Da rifare</th>
            <th scope="col" className="ui-num">
              Costo dell’agente
            </th>
            <th scope="col">Costo per accettato</th>
            <th scope="col">Lavoro manuale</th>
            <th scope="col">Manuale per risultato</th>
            <th scope="col">Differenza stimata per accettato</th>
            <th scope="col" className="ui-num">
              Interventi
            </th>
          </tr>
        </thead>
        <tbody>
          {costs.tasks.map((row) => (
            <tr key={row.taskKey}>
              <td data-label="Compito" className="ui-cell-item">
                <span className="ui-cell-stack">
                  <span>{reportTask(row.taskKey).title}</span>
                  <span className="ui-cell-detail">
                    Riferimento: <Link href={`${MANUAL_BASELINE_HREF}?compito=${encodeURIComponent(row.taskKey)}`}>{baselineSummary(row.baseline)}</Link>
                  </span>
                </span>
              </td>
              <Cells row={row} />
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" data-label="Compito" className="ui-cell-item">
              Totale del periodo
            </th>
            <Cells row={costs.total} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
