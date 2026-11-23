// Banca con dati dimostrativi (anteprima dello stile, solo in sviluppo): conti, esito di un caricamento con movimenti
// già presenti, rifiuti (saldi che non tornano, conto non registrato) e movimenti con un markup nella causale, che resta
// testo semplice. Nessuna chiamata all'API.
import { accountColumns, TransactionTotalsFooter, transactionColumns } from '../../components/bank';
import { BankPreviewInterpretationView, BankRawRowsTable } from '../../components/bank-file-preview';
import { BankProfileEditor } from '../../components/bank-profile-editor';
import { BankUploadForm } from '../../components/bank-upload-form';
import { profileFormValues } from '../../lib/bank-profile-forms';
import { previewBankFileDemo, previewBankProfileSave, previewBankUpload } from './actions';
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
} from './bank-preview-data';

export function BankPreview() {
  const columns = transactionColumns(true);
  return (
    <>
      <Card title="Banca: conti (demo)" className="span-12">
        <DataTable caption="Conti (demo)" rows={[DEMO_BANK_ACCOUNT, DEMO_BANK_ACCOUNT_OVERDRAWN]} columns={accountColumns} rowKey={(row) => row.id} />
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
    </>
  );
}
