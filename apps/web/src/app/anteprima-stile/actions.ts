'use server';

// Azioni della sola anteprima dello stile: non chiamano l'API, rispondono con esiti dimostrativi.
import { notFound } from 'next/navigation';
import { prepare } from '../../lib/crm-forms';
import type { FormState } from '../../lib/form-state';
import { agentBudgetSpec } from '../../lib/agent-budget-forms';
import { manualBaselineSpec, verdictSpec } from '../../lib/agent-cost-forms';
import { actionReconcileSpec } from '../../lib/action-forms';
import { gateDecisionSpec } from '../../lib/gate-forms';
import { internalCostSpec } from '../../lib/internal-cost-forms';
import { categoryVatRateSpec } from '../../lib/management-accounts-forms';
import { bankAccountFicLinkSpec, ficPaymentCreateSpec } from '../../lib/fic-payment-forms';
import { paymentMatchBatchSpec, paymentMatchConfirmSpec, paymentMatchDiscardBatchSpec } from '../../lib/payment-match-forms';
import { batchResultState } from '../../lib/payment-match-labels';
import { DEMO_BATCH_RESPONSE } from './payment-match-preview-data';
import { type AssignmentResult, modelBudgetSpec, modelCatalogCreateSpec } from '../../lib/model-forms';
import { DEMO_VIOLATIONS } from './models-preview-data';
import type { BankPreviewOutcome } from '../banca/actions';
import { uploadSuccessState } from '../../lib/bank-labels';
import { profileFromForm } from '../../lib/bank-profile-forms';
import { blocksState, classifyInBlocks } from '../../lib/expense-group-batch';
import { expenseBatchSpec, expenseClassificationSpec, expenseGroupBatchSpec } from '../../lib/expense-forms';
import { batchClassificationState } from '../../lib/expense-labels';
import { internalTransferBatchSpec } from '../../lib/internal-transfer-forms';
import { batchTransferState } from '../../lib/internal-transfer-labels';
import { DEMO_EXPENSE_BATCH_RESPONSE } from './expense-preview-data';
import { demoGroupBlock } from './expense-group-preview-data';
import { DEMO_BANK_CSV_UPLOAD, DEMO_BANK_FILE_PREVIEW, DEMO_BANK_FILE_ROW_ERROR, DEMO_TRANSFER_BATCH_RESPONSE } from './bank-preview-data';

/** Come `previewSubmit`, per i moduli legati a un identificativo (compiti proposti dal CEO). */
export async function previewTaskSubmit(_id: string, _form: FormData): Promise<FormState> {
  return previewSubmit();
}

export async function previewSubmit(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return {
    status: 'error',
    formError: 'Esempio di errore generale: il messaggio dell\'API compare qui, in cima al modulo.',
    fieldErrors: { vatNumber: 'Esempio: esiste già un cliente con questa partita IVA.' },
  };
}

/**
 * Cambio di modello della sola anteprima (dati dimostrativi, nessuna chiamata all'API): senza forzatura risponde come il
 * 409 `MODEL_DATA_CLASS_VIOLATION`, così si provano «Annulla» e «Forza»; con la forzatura confermata risponde riuscito.
 */
export async function previewModelAssignment(form: FormData): Promise<AssignmentResult> {
  if (process.env.NODE_ENV === 'production') notFound();
  if (form.get('force.violations')) {
    return { kind: 'state', state: { status: 'success', fieldErrors: {}, message: 'Esempio: forzatura confermata (demo, nulla è stato salvato).' } };
  }
  return { kind: 'violations', mismatch: false, violations: DEMO_VIOLATIONS };
}

/**
 * Nuova voce del catalogo della sola anteprima: controlla il modulo con lo stesso schema della pagina vera e non salva
 * nulla. La configurazione della strada (endpoint, regione AWS) e la regione dei dati le controllerebbe l'API con
 * `@iconweave/core`: qui non si ripetono.
 */
export async function previewCatalogCreate(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(modelCatalogCreateSpec, form);
  if (!prepared.ok) return prepared.state;
  return {
    status: 'success',
    fieldErrors: {},
    message: "Esempio: il modulo è valido (demo, nulla è stato salvato). Strada, endpoint e regione li controllerebbe l'API.",
  };
}

/** Richiesta di un rapporto della sola anteprima: non accoda nulla e non chiama alcun modello. */
export async function previewReportRequest(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: rapporto in coda (demo, nulla è stato accodato).' };
}

/** Voto e scoperta del confronto tra modelli della sola anteprima: nulla si salva. */
export async function previewComparisonAction(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: fatto (demo, nulla è stato salvato).' };
}

/** Tetto di spesa della sola anteprima: controlla il modulo con lo stesso schema della pagina vera e non salva nulla. */
export async function previewModelBudget(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(modelBudgetSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: tetto controllato (demo, nulla è stato salvato).' };
}

/** Pianificazione della sola anteprima: non salva nulla e non chiama l'API. */
export async function previewReportSchedule(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: pianificazione controllata (demo, nulla è stato salvato).' };
}

/**
 * «Prepara l'invio» di una versione dell'offerta della sola anteprima: nessuna chiamata all'API, nessuna email e nessuna
 * richiesta di consenso; risponde come il rifiuto del Governor per permesso mancante, così si vede il rimando.
 */
export async function previewProposalSend(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return {
    status: 'error',
    formError: 'Esempio: il Governor ha negato la richiesta (permesso mancante). Nulla è stato preparato (demo).',
    fieldErrors: {},
    errorCode: 'OUTBOUND_EMAIL_DENIED',
    ruleCode: 'CAPABILITY_MISSING',
  };
}

/** Costo giornaliero interno della sola anteprima: controlla il modulo con lo stesso schema della pagina vera e non salva nulla. */
export async function previewInternalCost(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(internalCostSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: costo controllato (demo, nulla è stato salvato).' };
}

/** Giudizio su un rapporto della sola anteprima: controlla il modulo con lo stesso schema della pagina vera, non salva nulla. */
export async function previewVerdict(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(verdictSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: giudizio controllato (demo, nulla è stato salvato).' };
}

/** Riferimento manuale della sola anteprima: controlla il modulo con lo stesso schema della pagina vera, non salva nulla. */
export async function previewManualBaseline(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(manualBaselineSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: riferimento controllato (demo, nulla è stato salvato).' };
}

/** Verbale di un gate della sola anteprima: controlla il modulo con lo stesso schema della pagina vera, non salva nulla. */
export async function previewGateDecision(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(gateDecisionSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: verbale controllato (demo, nulla è stato firmato).' };
}

/**
 * Anteprima del profilo di lettura della sola anteprima dello stile: il file non si legge (nessuna chiamata all'API);
 * il profilo del modulo si controlla con lo stesso schema della pagina vera e si risponde con le righe dimostrative.
 * Senza «righe da saltare in fondo» la riga del totale dà l'errore di riga, come farebbe il file vero.
 */
export async function previewBankFileDemo(form: FormData): Promise<BankPreviewOutcome> {
  if (process.env.NODE_ENV === 'production') notFound();
  const profile = profileFromForm(form, 'csv');
  if (!profile.ok) return { status: 'ok', preview: { ...DEMO_BANK_FILE_PREVIEW, interpretation: null }, profileErrors: profile.fieldErrors };
  return { status: 'ok', preview: profile.config.skipBottom > 0 ? DEMO_BANK_FILE_PREVIEW : DEMO_BANK_FILE_ROW_ERROR, profileErrors: null };
}

/** Salvataggio del profilo della sola anteprima: nulla si salva. */
export async function previewBankProfileSave(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const profile = profileFromForm(form, 'csv');
  if (!profile.ok) return { status: 'error', fieldErrors: profile.fieldErrors, formError: 'Controlla i campi segnati.' };
  return { status: 'success', fieldErrors: {}, message: 'Esempio: profilo valido (demo, nulla è stato salvato).' };
}

/** Caricamento della sola anteprima: risponde come un CSV caricato senza saldi. */
export async function previewBankUpload(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return uploadSuccessState(DEMO_BANK_CSV_UPLOAD);
}

/** Abbinamento a mano della sola anteprima: controlla il modulo con lo stesso schema della pagina vera, non salva nulla. */
/** Conferma in blocco dimostrativa: risponde sempre con l'esito misto della demo (nulla è stato salvato). */
export async function previewPaymentMatchBatch(labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(paymentMatchBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  return batchResultState('confirm', DEMO_BATCH_RESPONSE, labels);
}

/** Scarto in blocco dimostrativo: tutte «scartate» (nulla è stato salvato). */
export async function previewPaymentMatchDiscardBatch(labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(paymentMatchDiscardBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  const results = prepared.input.proposals.map((proposal, index) => ({
    index,
    key: `${proposal.bankTransactionId}:${[...proposal.invoicePaymentIds].sort().join(',')}`,
    ok: true,
    matchId: null,
    discardId: `demo-${index}`,
    code: null,
    message: null,
    field: null,
    reasons: [],
    limit: null,
    available: null,
  }));
  return batchResultState('discard', { results, succeeded: results.length, failed: 0 }, labels);
}

export async function previewPaymentMatch(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(paymentMatchConfirmSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: abbinamento controllato (demo, nulla è stato salvato).' };
}

/** Registrazione su Fatture in Cloud della sola anteprima (puntata 58): controlla il modulo e non crea nulla. */
export async function previewFicPayment(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(ficPaymentCreateSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: richiesta di consenso preparata (demo, nulla è stato salvato né scritto su Fatture in Cloud).' };
}

/** Registrazione dall'abbinamento della sola anteprima: risponde come l'API quando i conti non sono collegati. */
export async function previewFicPaymentFromMatch(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return {
    status: 'error',
    fieldErrors: {},
    formError: 'Esempio: la registrazione non si può preparare.',
    formErrorDetails: ['Il conto del movimento non è collegato a un conto di Fatture in Cloud: collegalo dalla scheda del conto.'],
  };
}

/** Collegamento del conto della sola anteprima. */
export async function previewBankAccountFicLink(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(bankAccountFicLinkSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: collegamento salvato (demo, nulla è stato salvato).' };
}

/** Classificazione in blocco dimostrativa (puntata 59): esito misto riga per riga, nulla è stato salvato. */
export async function previewExpenseBatch(outcome: 'expense' | 'not_expense', labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  form.set('outcome', outcome);
  const prepared = prepare(expenseBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  return batchClassificationState(outcome, DEMO_EXPENSE_BATCH_RESPONSE, labels);
}

/** Uscite di un gruppo dimostrative (puntata 99): i blocchi veri, con risposte inventate; nulla è stato salvato. */
export async function previewExpenseGroup(outcome: 'expense' | 'not_expense', labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  form.set('outcome', outcome);
  const prepared = prepare(expenseGroupBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  return blocksState(outcome, await classifyInBlocks(prepared.input.transactionIds, async (ids) => demoGroupBlock(ids)), labels);
}

/** Giroconti in blocco dimostrativi (puntata 99): esito misto, nulla è stato salvato. */
export async function previewTransferBatch(labels: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(internalTransferBatchSpec, form);
  if (!prepared.ok) return prepared.state;
  return batchTransferState(DEMO_TRANSFER_BATCH_RESPONSE, labels);
}

/** Classificazione dimostrativa di un movimento: controlla i campi e risponde riuscita, senza salvare nulla. */
export async function previewExpenseClassification(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(expenseClassificationSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: classificazione riuscita (nella pagina vera si ricarica la scheda del movimento).' };
}

/** Aliquota presunta di una categoria (puntata 60): controllo del modulo, nessuna scrittura. */
export async function previewCategoryVatRate(_categoryId: string, form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(categoryVatRateSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: aliquota salvata (nella pagina vera si ricarica l’elenco delle categorie).' };
}

/** Verifica presso il fornitore dalla scheda di un'azione (demo): nulla è accodato, nessun fornitore è chiamato. */
export async function previewActionVerification(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(actionReconcileSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: verifica chiesta (demo, nulla è stato accodato).' };
}

/** Backup (demo): «Copia adesso», «Prova il ripristino» e impostazioni; nulla è accodato né salvato. */
export async function previewBackup(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: nella pagina vera la richiesta va all’API e il worker la esegue (demo, nulla è stato accodato).' };
}

/** Conservazione (demo): «Pulisci adesso» e giorni da tenere; nulla è accodato né salvato. */
export async function previewRetention(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: nella pagina vera la richiesta va all’API e la pulizia la esegue il worker (demo, nulla è stato accodato né salvato).' };
}

/** Ripresa (demo): «Chiedi di nuovo» un rapporto interrotto; nulla è accodato. */
export async function previewResume(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: nella pagina vera parte un rapporto nuovo, collegato a quello interrotto (demo, nulla è stato accodato).' };
}

/** Deleghe e presa in carico (demo): la policy e i compiti non cambiano. */
export async function previewDelegation(): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  return { status: 'success', fieldErrors: {}, message: 'Esempio: nella pagina vera la modifica va all’API e la decide il Governor (demo, nulla è stato salvato).' };
}

export async function previewAgentBudget(form: FormData): Promise<FormState> {
  if (process.env.NODE_ENV === 'production') notFound();
  const prepared = prepare(agentBudgetSpec, form);
  if (!prepared.ok) return prepared.state;
  return { status: 'success', fieldErrors: {}, message: 'Esempio: tetto dell’agente controllato (demo, nulla è stato salvato).' };
}
