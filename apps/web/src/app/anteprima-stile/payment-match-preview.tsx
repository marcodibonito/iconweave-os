// Anteprima della riconciliazione (puntata 57): proposte (una combinazione e due ambigue), abbinamenti confermati e
// annullati, riepilogo, rate da guardare, riconciliazione nella scheda del movimento e della fattura, abbinamento a mano.
// Dati inventati, nessuna chiamata all'API; tabelle senza comandi.
import { INSTALLMENT_COLUMNS, InstallmentReconciliation, MatchSummary, matchColumns, matchProposalColumns, MovementReconciliation, proposalRowClass } from '../../components/payment-matches';
import { ManualMatchForm } from '../../components/payment-match-manual-form';
import { ProposalSelection } from '../../components/payment-match-batch';
import { FormStateMessages } from '../../components/form';
import { Card, DataTable, Notice } from '../../components/ui';
import { batchLabels, batchProposalOf, manualMatchRows } from '../../lib/payment-match-forms';
import { batchResultState, exclusionsText, manualMatchWarningTexts, MATCH_NOTE, OPEN_INSTALLMENT_RULE, sureMeaning } from '../../lib/payment-match-labels';
import { previewPaymentMatch, previewPaymentMatchBatch, previewPaymentMatchDiscardBatch } from './actions';
import {
  DEMO_BATCH_RESPONSE,
  DEMO_CITED_CITATIONS,
  DEMO_CITED_MANUAL_ROWS,
  DEMO_CITED_MOVEMENT_DATE,
  DEMO_CITED_MOVEMENT_DETAILS,
  DEMO_CITED_RECONCILIATION,
  DEMO_CITED_WARNINGS,
  DEMO_CLOSED_INSTALLMENT_RECONCILIATIONS,
  DEMO_INSTALLMENT_RECONCILIATION,
  DEMO_MANUAL_ROWS,
  DEMO_MATCH_PROPOSALS,
  DEMO_MATCH_SUMMARY,
  DEMO_MATCHES,
  DEMO_MOVEMENT_RECONCILIATION,
  DEMO_REVIEW_INSTALLMENTS,
} from './payment-match-preview-data';

export function PaymentMatchPreview() {
  return (
    <>
      <Card title="Riconciliazione: riepilogo (demo)" className="span-12">
        <Notice tone="info">{MATCH_NOTE}</Notice>
        <MatchSummary summary={DEMO_MATCH_SUMMARY} />
      </Card>
      <Card title="Riconciliazione: proposte, una combinazione e due da scegliere (demo, senza comandi)" className="span-12">
        <p className="ui-form-note">{exclusionsText(DEMO_MATCH_PROPOSALS.excludedByReason)}</p>
        <DataTable caption="Proposte di abbinamento (demo)" rows={DEMO_MATCH_PROPOSALS.items} columns={matchProposalColumns({ selection: false, commands: false })} rowKey={(row) => row.key} rowClassName={proposalRowClass} />
      </Card>
      <BatchPreview />
      <CitedMovementPreview />
      <Card title="Riconciliazione: abbinamenti confermati e annullati (demo, senza comandi)" className="span-12">
        <DataTable caption="Abbinamenti (demo)" rows={DEMO_MATCHES} columns={matchColumns(false)} rowKey={(row) => row.id} />
      </Card>
      <Card title="Riconciliazione: rate da guardare (demo)" className="span-12">
        <DataTable caption="Rate da guardare (demo)" rows={DEMO_REVIEW_INSTALLMENTS} columns={INSTALLMENT_COLUMNS} rowKey={(row) => row.installmentId} />
      </Card>
      <Card title="Scheda del movimento: riconciliazione e abbinamento a mano (demo)" className="span-7">
        <MovementReconciliation reconciliation={DEMO_MOVEMENT_RECONCILIATION} />
        <ManualMatchForm action={previewPaymentMatch} transactionId="00000000-0000-4000-8000-0000000000e2" rows={manualMatchRows(DEMO_MANUAL_ROWS)} currency="EUR" residual="500.00" />
      </Card>
      <Card title="Scheda della fattura: riconciliazione della rata (demo)" className="span-5">
        <InstallmentReconciliation reconciliation={DEMO_INSTALLMENT_RECONCILIATION} currency="EUR" />
      </Card>
      <Card title="Scheda della fattura: rate che non si abbinano (demo)" className="span-12">
        <p className="card-note">{OPEN_INSTALLMENT_RULE}</p>
        <DataTable
          caption="Rate chiuse, stornate o non più presenti (demo)"
          rows={DEMO_CLOSED_INSTALLMENT_RECONCILIATIONS}
          rowKey={(row) => row.key}
          columns={[
            { header: 'Rata', primary: true, cell: (row) => row.title },
            { header: 'Movimenti', cell: (row) => <InstallmentReconciliation reconciliation={row.reconciliation} currency="EUR" /> },
          ]}
        />
      </Card>
    </>
  );
}

/** Selezione in blocco con le azioni dimostrative (nessuna chiamata all'API) ed esito misto già mostrato. */
function BatchPreview() {
  const items = DEMO_MATCH_PROPOSALS.items.map(batchProposalOf);
  const labels = batchLabels(items);
  return (
    <>
      <Card title="Riconciliazione: proposte sicure e scelta in blocco (demo)" className="span-12">
        <p className="ui-form-note">{sureMeaning(DEMO_MATCH_PROPOSALS.nearDays)}</p>
        <ProposalSelection
          items={items}
          confirmAction={previewPaymentMatchBatch.bind(null, labels)}
          discardAction={previewPaymentMatchDiscardBatch.bind(null, labels)}
        >
          <DataTable
            caption="Proposte con la scelta in blocco (demo)"
            rows={DEMO_MATCH_PROPOSALS.items}
            columns={matchProposalColumns({ selection: true, commands: false })}
            rowKey={(row) => row.key}
            rowClassName={proposalRowClass}
          />
        </ProposalSelection>
      </Card>
      <Card title="Riconciliazione: esito misto di una conferma in blocco (demo)" className="span-12">
        <FormStateMessages state={batchResultState('confirm', DEMO_BATCH_RESPONSE, labels)} />
      </Card>
    </>
  );
}

/** Il caso del 4/9 con dati inventati: il movimento cita la fattura 38, già pagata; nessuna proposta sulla 42, abbinamento a mano con l'avviso. */
function CitedMovementPreview() {
  const warnings = manualMatchWarningTexts(DEMO_CITED_MANUAL_ROWS, DEMO_CITED_WARNINGS, DEMO_CITED_CITATIONS, DEMO_CITED_MOVEMENT_DATE);
  return (
    <Card title="Scheda del movimento: la fattura citata nei dettagli (demo)" className="span-12">
      <p className="ui-form-note bank-original">Dettagli: {DEMO_CITED_MOVEMENT_DETAILS}</p>
      <MovementReconciliation reconciliation={DEMO_CITED_RECONCILIATION} incoming />
      <ManualMatchForm
        action={previewPaymentMatch}
        transactionId="00000000-0000-4000-8000-0000000000e6"
        rows={manualMatchRows(DEMO_CITED_MANUAL_ROWS, warnings)}
        currency="EUR"
        residual="4880.00"
        warnings={warnings}
      />
    </Card>
  );
}
