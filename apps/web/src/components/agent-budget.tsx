// Componenti della sezione «Tetto per agente» (puntata 86): tabella dei cinque agenti con la barra del mese e la storia
// delle versioni di un agente. Solo aspetto: importi, residuo, percentuali e blocchi li calcola l'API. La tabella segue
// `.ui-card-table` (a schede sotto 56rem di riquadro) e la barra non dice nulla con il solo colore: accanto ci sono lo
// stato in parole e gli importi.
import type { AgentBudgetRowResponse, AgentBudgetVersionResponse } from '@iconweave/contracts';
import { AGENT_BUDGET_NO_LIMIT_TEXT, agentBudgetAgentName, agentBudgetLine, agentBudgetState } from '../lib/agent-budget-labels';
import { formatDateTime } from '../lib/format';
import { barPercent, eurText } from '../lib/model-budget-labels';
import { AUTHOR_TEXT } from '../lib/model-labels';
import { PlainText } from './approvals';
import { DataTable, Pill } from './ui';

/** Barra del mese dell'agente con il segno dell'80%; senza tetto proprio niente barra. */
export function AgentBudgetBar({ row }: { row: AgentBudgetRowResponse }) {
  if (row.limitEur === null) return null;
  const state = agentBudgetState(row);
  const fill = row.percent === null ? (row.blocked ? 100 : 0) : barPercent(row.percent);
  const name = agentBudgetAgentName(row.agentKey);
  return (
    <div
      className={`budget-bar budget-bar-${state.tone} agent-budget-bar`}
      role="img"
      aria-label={`${name}: ${agentBudgetLine(row)}. ${state.label}.`}
      style={{ ['--r' as string]: String(fill / 100) }}
    >
      <span className="budget-bar-fill" />
      <span className="budget-bar-mark" style={{ ['--at' as string]: '80%' }} aria-hidden="true">
        <span className="budget-bar-mark-label">80%</span>
      </span>
    </div>
  );
}

/** Tabella dei cinque agenti: tetto (o nessun tetto proprio), speso, prenotato, residuo, barra e stato. */
export function AgentBudgetTable({ rows }: { rows: readonly AgentBudgetRowResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table agent-budget-table">
      <table className="ui-table">
        <caption className="sr-only">Tetto del mese per agente, con lo speso, il prenotato e il residuo</caption>
        <thead>
          <tr>
            <th scope="col">Agente</th>
            <th scope="col">Tetto del mese</th>
            <th scope="col" className="ui-num">
              Speso
            </th>
            <th scope="col" className="ui-num">
              Prenotato
            </th>
            <th scope="col" className="ui-num">
              Resta
            </th>
            <th scope="col">Andamento</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const state = agentBudgetState(row);
            return (
              <tr key={row.agentKey} id={`tetto-agente-${row.agentKey}`}>
                <td data-label="Agente" className="ui-cell-item">
                  <span className="ui-cell-stack">
                    <span>{agentBudgetAgentName(row.agentKey)}</span>
                    <span className="ui-cell-detail">{row.current ? `Versione ${row.current.version}` : 'Mai impostato'}</span>
                  </span>
                </td>
                <td data-label="Tetto del mese">
                  {row.limitEur === null ? (
                    <span className="ui-cell-detail">{AGENT_BUDGET_NO_LIMIT_TEXT}</span>
                  ) : (
                    <span className="ui-cell-stack">
                      <span>{eurText(row.limitEur)}</span>
                      {row.aboveGeneral && <span className="ui-cell-detail">Oltre il tetto generale: vale il generale</span>}
                    </span>
                  )}
                </td>
                <td data-label="Speso" className="ui-num">
                  {eurText(row.spentEur)}
                </td>
                <td data-label="Prenotato" className="ui-num">
                  {eurText(row.reservedEur)}
                </td>
                <td data-label="Resta" className="ui-num">
                  {row.remainingEur === null ? '—' : eurText(row.remainingEur)}
                </td>
                <td data-label="Andamento">
                  <span className="ui-cell-stack">
                    <Pill tone={state.tone}>{state.label}</Pill>
                    <span className="ui-cell-detail">{agentBudgetLine(row)}</span>
                    <AgentBudgetBar row={row} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Storia delle versioni del tetto di un agente, dalla più recente (sola aggiunta). */
export function AgentBudgetVersionsTable({ rows }: { rows: readonly AgentBudgetVersionResponse[] }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      caption="Versioni del tetto dell’agente, dalla più recente"
      columns={[
        { header: 'Versione', primary: true, cell: (row) => `Versione ${row.version}` },
        { header: 'Tetto del mese', cell: (row) => (row.monthlyLimitEur === null ? AGENT_BUDGET_NO_LIMIT_TEXT : eurText(row.monthlyLimitEur)) },
        { header: 'Motivo', cell: (row) => <PlainText value={row.reason} /> },
        { header: 'Chi e quando', cell: (row) => `${AUTHOR_TEXT}, ${formatDateTime(row.createdAt)}` },
      ]}
    />
  );
}
