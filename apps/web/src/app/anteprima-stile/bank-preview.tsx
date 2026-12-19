// Banca con dati dimostrativi (anteprima dello stile, solo in sviluppo): conti, esito di un caricamento con movimenti
// già presenti, rifiuti (saldi che non tornano, conto non registrato) e movimenti con un markup nella causale, che resta
// testo semplice. Nessuna chiamata all'API.
import { accountColumns, importColumns, TransactionTotalsFooter, transactionColumns } from '../../components/bank';
import { BankPreviewInterpretationView, BankRawRowsTable } from '../../components/bank-file-preview';
import { BankProfileEditor } from '../../components/bank-profile-editor';
import { BankUploadForm } from '../../components/bank-upload-form';
import { TransferSelection } from '../../components/internal-transfer-batch';
import { proposalColumns, transferColumns } from '../../components/internal-transfers';
import { detailsInReferenceWarning, intesaPresetConfig, paypalPresetConfig, profileFormValues } from '../../lib/bank-profile-forms';
import { BANK_PAYPAL_PRESET_NOTE } from '@iconweave/contracts';
import { batchPairs, batchTransferState, pairLabel, proposalPairValue, TRANSFER_NOTE } from '../../lib/internal-transfer-labels';
import { previewBankFileDemo, previewBankProfileSave, previewBankUpload, previewTransferBatch } from './actions';
import { FormStateMessages } from '../../components/form';
import { Card, DataTable, Notice } from '../../components/ui';
import { BANK_UPLOAD_NOTICE, uploadErrorState, uploadSuccessState } from '../../lib/bank-labels';
import {
  DEMO_BANK_ACCOUNT,
  DEMO_BANK_ACCOUNT_OVERDRAWN,
  DEMO_BANK_BALANCE_ERROR,
  DEMO_BANK_CSV_UPLOAD,
  DEMO_BANK_FILE_PREVIEW,
  DEMO_BANK_FILE_ROW_ERROR,
  DEMO_BANK_PROFILE_CONFIG,
  DEMO_BANK_TOTALS,
  DEMO_BANK_TRANSACTIONS,
  DEMO_BANK_UNKNOWN_ACCOUNT_ERROR,
  DEMO_BANK_UPLOAD,
  DEMO_DETAILS_FILE_PREVIEW,
  DEMO_DETAILS_IN_REFERENCE_ERROR,
  DEMO_DETAILS_OLD_PROFILE,
  DEMO_DETAILS_OLD_XLSX_PROFILE,
  DEMO_DETAILS_TRANSACTIONS,
  DEMO_DETAILS_UPLOAD,
  DEMO_DUPLICATE_OTHER_ACCOUNT_ERROR,
  DEMO_DUPLICATE_SAME_PROFILE_ERROR,
  DEMO_SAME_FILE_IMPORTS,
  DEMO_PAYPAL_ACCOUNT,
  DEMO_PAYPAL_RUNNING_BALANCE_ERROR,
  DEMO_PAYPAL_TRANSACTIONS,
  DEMO_PAYPAL_UPLOAD,
  DEMO_TRANSFER_BATCH_RESPONSE,
  DEMO_TRANSFER_PROPOSALS,
  DEMO_TRANSFERS,
} from './bank-preview-data';

export function BankPreview() {
  const columns = transactionColumns(true);
  const transferPairs = batchPairs(DEMO_TRANSFER_PROPOSALS.items);
  const transferLabels = Object.fromEntries(DEMO_TRANSFER_PROPOSALS.items.map((proposal) => [proposalPairValue(proposal), pairLabel(proposal)]));
  return (
    <>
      <Card title="Banca: conti (demo)" className="span-12">
        <DataTable caption="Conti (demo)" rows={[DEMO_BANK_ACCOUNT, DEMO_BANK_ACCOUNT_OVERDRAWN, DEMO_PAYPAL_ACCOUNT]} columns={accountColumns} rowKey={(row) => row.id} />
      </Card>
      <Card title="Banca: esito di un caricamento con movimenti già presenti (demo)" className="span-12">
        <Notice tone="info">{BANK_UPLOAD_NOTICE}</Notice>
        <FormStateMessages state={uploadSuccessState(DEMO_BANK_UPLOAD)} />
      </Card>
      <Card title="Banca: estratto rifiutato, i saldi non tornano (demo)" className="span-6">
        <FormStateMessages state={uploadErrorState(422, DEMO_BANK_BALANCE_ERROR)} />
      </Card>
      <Card title="Banca: estratto di un conto non registrato (demo)" className="span-6">
        <FormStateMessages state={uploadErrorState(422, DEMO_BANK_UNKNOWN_ACCOUNT_ERROR)} />
      </Card>
      <Card title="Banca: anteprima di un CSV con le colonne e i movimenti letti (demo)" className="span-12">
        <BankRawRowsTable preview={DEMO_BANK_FILE_PREVIEW} headerRow={2} />
        {DEMO_BANK_FILE_PREVIEW.interpretation && <BankPreviewInterpretationView interpretation={DEMO_BANK_FILE_PREVIEW.interpretation} />}
      </Card>
      <Card title="Banca: errore in una riga, la riga del totale non saltata (demo)" className="span-6">
        {DEMO_BANK_FILE_ROW_ERROR.interpretation && <BankPreviewInterpretationView interpretation={DEMO_BANK_FILE_ROW_ERROR.interpretation} />}
      </Card>
      <Card title="Banca: caricamento di un CSV senza saldi (demo)" className="span-6">
        <FormStateMessages state={uploadSuccessState(DEMO_BANK_CSV_UPLOAD)} />
      </Card>
      <Card title="Banca: profilo CSV con dare e avere (demo, nulla si salva; l’anteprima usa righe dimostrative)" className="span-12">
        <BankProfileEditor
          format="csv"
          values={profileFormValues(DEMO_BANK_PROFILE_CONFIG, 'csv')}
          version={2}
          save={previewBankProfileSave}
          preview={previewBankFileDemo}
        />
      </Card>
      <Card title="Banca: carica un CSV, conto e saldi facoltativi (demo)" className="span-12">
        <BankUploadForm action={previewBankUpload} accounts={[DEMO_BANK_ACCOUNT, DEMO_BANK_ACCOUNT_OVERDRAWN]} initialFormat="csv" initialAccountId={DEMO_BANK_ACCOUNT.id} />
      </Card>
      <Card title="Banca: movimenti, markup nella causale come testo (demo)" className="span-12">
        <DataTable
          caption="Movimenti (demo)"
          rows={DEMO_BANK_TRANSACTIONS}
          columns={columns}
          rowKey={(row) => row.id}
          footer={<TransactionTotalsFooter totals={DEMO_BANK_TOTALS} leading={columns.length - 1} shown={DEMO_BANK_TRANSACTIONS.length} />}
        />
      </Card>
      <Card title="PayPal: movimenti con commissione collegata, importo in dollari convertito e giroconto (demo)" className="span-12">
        <DataTable caption="Movimenti PayPal (demo)" rows={DEMO_PAYPAL_TRANSACTIONS} columns={columns} rowKey={(row) => row.id} />
      </Card>
      <Card title="PayPal: caricamento del rapporto delle attività con righe saltate e saldi dal file (demo)" className="span-6">
        <FormStateMessages state={uploadSuccessState(DEMO_PAYPAL_UPLOAD)} />
      </Card>
      <Card title="PayPal: il saldo progressivo non torna (demo)" className="span-6">
        {DEMO_PAYPAL_RUNNING_BALANCE_ERROR.interpretation && <BankPreviewInterpretationView interpretation={DEMO_PAYPAL_RUNNING_BALANCE_ERROR.interpretation} />}
      </Card>
      <Card title="PayPal: profilo proposto per il rapporto in italiano (demo, nulla si salva)" className="span-12">
        <Notice tone="info">{BANK_PAYPAL_PRESET_NOTE}</Notice>
        <BankProfileEditor format="csv" values={profileFormValues(paypalPresetConfig('it', 'csv'), 'csv')} version={0} save={previewBankProfileSave} preview={previewBankFileDemo} />
      </Card>
      <Card title="Dettagli dell’operazione: movimenti in stile Intesa Sanpaolo, accorciati alla vista e interi al passaggio (demo)" className="span-12">
        <DataTable caption="Movimenti con i dettagli dell’operazione (demo)" rows={DEMO_DETAILS_TRANSACTIONS} columns={columns} rowKey={(row) => row.id} />
      </Card>
      <Card title="Dettagli dell’operazione: anteprima del file con la loro colonna (demo)" className="span-12">
        <BankRawRowsTable preview={DEMO_DETAILS_FILE_PREVIEW} headerRow={2} />
        {DEMO_DETAILS_FILE_PREVIEW.interpretation && <BankPreviewInterpretationView interpretation={DEMO_DETAILS_FILE_PREVIEW.interpretation} />}
      </Card>
      <Card title="Dettagli dell’operazione: profilo vecchio, dettagli nel riferimento (demo)" className="span-6">
        <FormStateMessages state={uploadErrorState(422, DEMO_DETAILS_IN_REFERENCE_ERROR)} />
        {detailsInReferenceWarning(DEMO_DETAILS_OLD_PROFILE) && <Notice tone="error">{detailsInReferenceWarning(DEMO_DETAILS_OLD_PROFILE)}</Notice>}
      </Card>
      <Card title="Dettagli dell’operazione: lo stesso file ricaricato con il profilo nuovo, movimenti già presenti arricchiti (demo)" className="span-6">
        <FormStateMessages state={uploadSuccessState(DEMO_DETAILS_UPLOAD)} />
      </Card>
      <Card title="Stesso file e stesso profilo: rifiutato, con il rimando al profilo (demo)" className="span-6">
        <FormStateMessages state={uploadErrorState(409, DEMO_DUPLICATE_SAME_PROFILE_ERROR)} />
      </Card>
      <Card title="Stesso file su un altro conto: rifiutato (demo)" className="span-6">
        <FormStateMessages state={uploadErrorState(409, DEMO_DUPLICATE_OTHER_ACCOUNT_ERROR)} />
      </Card>
      <Card title="Caricamenti: lo stesso file letto con due versioni del profilo (demo)" className="span-12">
        <DataTable caption="Caricamenti dello stesso file (demo)" rows={DEMO_SAME_FILE_IMPORTS} columns={importColumns} rowKey={(row) => row.id} />
      </Card>
      <Card title="Dettagli dell’operazione: valori comuni per Intesa Sanpaolo sopra il profilo salvato (demo, nulla si salva)" className="span-12">
        <Notice tone="info">Campi riempiti con i valori comuni per Intesa Sanpaolo: non ancora salvati.</Notice>
        <BankProfileEditor
          format="xlsx"
          values={profileFormValues(intesaPresetConfig('xlsx', DEMO_DETAILS_OLD_XLSX_PROFILE), 'xlsx')}
          version={2}
          save={previewBankProfileSave}
          preview={previewBankFileDemo}
        />
      </Card>
      <Card title="Giroconti: proposte, una ambigua (demo, senza comandi)" className="span-12">
        <Notice tone="info">{TRANSFER_NOTE}</Notice>
        <DataTable
          caption="Proposte di giroconto (demo)"
          rows={DEMO_TRANSFER_PROPOSALS.items}
          columns={proposalColumns(false)}
          rowKey={(row) => `${row.outgoing.transactionId}|${row.incoming.transactionId}`}
        />
      </Card>
      <Card title="Giroconti: conferma in blocco, l’ambigua senza casella (demo)" className="span-12" id="giroconti-in-blocco">
        <TransferSelection items={transferPairs} shown={DEMO_TRANSFER_PROPOSALS.items.length} confirmAction={previewTransferBatch.bind(null, transferLabels)}>
          <DataTable
            caption="Proposte di giroconto da scegliere (demo)"
            rows={DEMO_TRANSFER_PROPOSALS.items}
            columns={proposalColumns(false)}
            rowKey={(row) => `${row.outgoing.transactionId}|${row.incoming.transactionId}`}
          />
        </TransferSelection>
      </Card>
      <Card title="Giroconti: esito in blocco, riga per riga (demo)" className="span-12">
        <FormStateMessages state={batchTransferState(DEMO_TRANSFER_BATCH_RESPONSE, transferLabels)} />
      </Card>
      <Card title="Giroconti: confermati (demo, senza comandi)" className="span-12">
        <DataTable caption="Giroconti confermati (demo)" rows={DEMO_TRANSFERS} columns={transferColumns(false)} rowKey={(row) => row.id} />
      </Card>
    </>
  );
}
