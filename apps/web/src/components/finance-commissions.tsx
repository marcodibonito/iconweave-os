// Provvigioni degli agenti di vendita nel cruscotto dell'amministrazione: il blocco con da pagare adesso, maturato non
// ancora pagabile, da restituire e il dettaglio per agente, e il numero principale «Provvigioni da pagare» (solo se
// c'è qualcosa da pagare). Mostrano i valori dell'API (`commissions` di `GET /finance/dashboard`), che coincidono con
// il riepilogo della pagina Provvigioni: nessuna somma o differenza calcolata qui. Il sistema non paga: il blocco
// rimanda alla pagina dove si registra un pagamento già eseguito.
import type { FinanceCommissionAgent, FinanceCommissions } from '@iconweave/contracts';
import { isPositive } from '../lib/commission-labels';
import { countLabel } from '../lib/format';
import { FinBlock, FinLink, Figures, LinkList, Money } from './finance';
import { AttentionIcon } from './icons';
import { ButtonLink, type Column, DataTable, Pill } from './ui';

export const COMMISSIONS_BLOCK_ID = 'provvigioni';

/** Numero principale in cima al cruscotto: compare solo se c'è qualcosa da pagare agli agenti. */
export function CommissionsKeyFigure({ commissions }: { commissions: FinanceCommissions }) {
  const { toPay } = commissions;
  if (!isPositive(toPay.amount)) return null;
  return (
    <article className="fin-key">
      <h2 className="fin-key-label">Provvigioni da pagare</h2>
      <p className="fin-key-value">
        <Money amount={toPay.amount} />
      </p>
      <p className="fin-key-detail">
        {countLabel(toPay.agents, 'agente', 'agenti')} · {countLabel(toPay.rows, 'riga liquidabile', 'righe liquidabili')}
      </p>
      <p className="fin-key-link">
        <a href={`#${COMMISSIONS_BLOCK_ID}`} className="fin-link">
          Dettaglio per agente
        </a>
      </p>
    </article>
  );
}

function AgentsTable({ agents }: { agents: readonly FinanceCommissionAgent[] }) {
  const columns: ReadonlyArray<Column<FinanceCommissionAgent>> = [
    {
      header: 'Agente',
      primary: true,
      cell: (agent) => (
        <span className="ui-cell-stack">
          <FinLink link={agent.link}>{agent.name}</FinLink>
          {agent.anomalies > 0 && <Pill tone="orange">{agent.anomalies === 1 ? '1 anomalia' : `${agent.anomalies} anomalie`}</Pill>}
        </span>
      ),
    },
    { header: 'Da pagare', numeric: true, cell: (agent) => <strong><Money amount={agent.toPay} /></strong> },
    { header: 'Non ancora pagabile', numeric: true, cell: (agent) => <Money amount={agent.pending} /> },
    {
      header: 'Da restituire',
      numeric: true,
      cell: (agent) => (isPositive(agent.toRecover) ? <span className="cm-owed"><Money amount={agent.toRecover} tone="plain" /></span> : <Money amount={agent.toRecover} />),
    },
    { header: 'Residuo', numeric: true, cell: (agent) => <Money amount={agent.residual} /> },
  ];
  return <DataTable caption="Provvigioni per agente, in euro" rows={agents} columns={columns} rowKey={(agent) => agent.supplierId} />;
}

/** Blocco delle provvigioni, subito dopo Crediti e Debiti. */
export function CommissionsBlock({ commissions }: { commissions: FinanceCommissions }) {
  const c = commissions;
  const empty = c.agents.length === 0 && c.otherAgents.count === 0;
  return (
    <FinBlock
      id={COMMISSIONS_BLOCK_ID}
      title="Provvigioni agli agenti"
      lead="Quanto devi adesso agli agenti di vendita, quanto è maturato ma non è ancora pagabile, e chi deve restituire qualcosa."
      basis={c.basis}
      noun="commissionRows"
    >
      {c.openReviews.count > 0 && (
        <div className="fin-quality" role="note">
          <p>
            <AttentionIcon size={16} />
            <span>
              <strong>{countLabel(c.openReviews.count, 'nota di credito da esaminare', 'note di credito da esaminare')}.</strong> Finché
              l&apos;esame è aperto il maturato può cambiare: <FinLink link={c.openReviews.link}>esamina</FinLink>.
            </span>
          </p>
        </div>
      )}
      {empty ? (
        <p className="fin-muted">Nessuna provvigione maturata: niente da pagare agli agenti di vendita.</p>
      ) : (
        <>
          <Figures
            items={[
              {
                label: 'Da pagare adesso',
                value: <Money amount={c.toPay.amount} />,
                detail: (
                  <>
                    {countLabel(c.toPay.rows, 'riga liquidabile', 'righe liquidabili')} · {countLabel(c.toPay.agents, 'agente', 'agenti')} ·{' '}
                    <FinLink link={c.toPay.link} />
                  </>
                ),
              },
              {
                label: 'Maturato, non ancora pagabile',
                value: <Money amount={c.pending.amount} />,
                detail: (
                  <>
                    {countLabel(c.pending.rows, 'riga', 'righe')}: non è ancora un debito · <FinLink link={c.pending.link} />
                  </>
                ),
              },
              {
                label: 'Da farsi restituire',
                value: isPositive(c.toRecover.amount) ? <span className="cm-owed"><Money amount={c.toRecover.amount} tone="plain" /></span> : <Money amount={c.toRecover.amount} />,
                detail: isPositive(c.toRecover.amount)
                  ? `${countLabel(c.toRecover.agents, 'agente', 'agenti')} · somme pagate e poi stornate, non sottratte dal da pagare`
                  : 'Nessuna somma da restituire',
              },
            ]}
          />
          <h3 className="fin-sub">Per agente</h3>
          <AgentsTable agents={c.agents} />
          {c.otherAgents.count > 0 && (
            <p className="fin-muted">
              Altri {countLabel(c.otherAgents.count, 'agente', 'agenti')}: da pagare <Money amount={c.otherAgents.toPay} /> · non ancora pagabile{' '}
              <Money amount={c.otherAgents.pending} /> · da restituire <Money amount={c.otherAgents.toRecover} tone="plain" /> ·{' '}
              <FinLink link={c.links.commissions}>tutti nella pagina Provvigioni</FinLink>
            </p>
          )}
          {c.anomalies > 0 && (
            <p className="fin-muted">
              {countLabel(c.anomalies, 'riga ha', 'righe hanno')} un&apos;anomalia da esaminare: il fatto d&apos;origine è cambiato.
            </p>
          )}
        </>
      )}
      <p className="card-note">
        Il sistema non paga: quando hai pagato un agente, registra il pagamento con la sua prova e il da pagare scende.
      </p>
      <div className="fin-actions">
        <ButtonLink href="/provvigioni/pagamenti/nuovo" size="sm">
          Registra un pagamento già eseguito
        </ButtonLink>
      </div>
      <LinkList
        label="Elenchi delle provvigioni"
        links={[
          { link: c.links.commissions, text: 'Tutte le provvigioni' },
          { link: c.links.payments, text: 'Pagamenti registrati' },
        ]}
      />
    </FinBlock>
  );
}
