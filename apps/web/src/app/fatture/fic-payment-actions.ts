'use server';

// Server Actions della registrazione su Fatture in Cloud (puntata 58): inoltrano all'API con il cookie del proprietario,
// dopo il controllo con gli schemi dei contratti. Nessuna di queste scrive su Fatture in Cloud: preparare una
// registrazione crea la richiesta di consenso L2; la decisione resta nella scheda della richiesta, la scrittura la fa il
// worker dopo l'approvazione. L'API resta l'autorità su rata, data, conto e permessi.
import type { FicPaymentAccountsResponse, FicPaymentBlockerResponse, InvoiceDetailResponse, InvoicePaymentUpdateCreateResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiGet } from '../../lib/api-data';
import { type FormState, formError, success } from '../../lib/form-state';
import { bankAccountFicLinkSpec, ficPaymentCreateSpec } from '../../lib/fic-payment-forms';
import { refreshPages, segment, submitForm } from '../../lib/submit';

/** I blocchi dell'API (rata, data, conto, abbinamento), tutti in parole sotto il messaggio. */
function withBlockers(state: FormState, body: unknown): FormState {
  const blockers = (body as { blockers?: FicPaymentBlockerResponse[] } | undefined)?.blockers;
  if (!Array.isArray(blockers) || blockers.length < 2) return state;
  return { ...state, formError: state.formError ?? 'La registrazione non si può preparare.', formErrorDetails: blockers.map((blocker) => blocker.message) };
}

async function send(form: FormData): Promise<FormState> {
  const result = await submitForm<InvoicePaymentUpdateCreateResponse>(ficPaymentCreateSpec, form, '/invoice-payment-updates', 'POST');
  if (!result.ok) {
    const state = withBlockers(result.state, result.body);
    if (result.code === 'FIC_PAYMENT_DENIED') {
      const denied: FormState = { ...state, errorCode: result.code };
      if (result.ruleCode !== undefined) denied.ruleCode = result.ruleCode;
      return denied;
    }
    return state;
  }
  refreshPages();
  redirect(`/approvazioni/${segment(result.data.approvalId)}?esito=fic-preparata`);
}

/** Dalla scheda della fattura: incasso, pagamento o storno di una rata. Riuscita ⇒ la scheda della richiesta di consenso. */
export async function createFicPaymentUpdate(form: FormData): Promise<FormState> {
  return send(form);
}

/**
 * Dalla riconciliazione («pagata in banca, non in Fatture in Cloud»): l'abbinamento della rata lo cerca qui, dalla scheda
 * della fattura letta adesso; data e conto li mette l'API dal movimento. Più abbinamenti sulla stessa rata ⇒ si sceglie
 * dalla scheda della fattura.
 */
export async function createFicPaymentFromMatch(invoiceId: string, invoicePaymentId: string, _form?: FormData): Promise<FormState> {
  const invoice = await apiGet<InvoiceDetailResponse>(`/invoices/${segment(invoiceId)}`);
  if (invoice.kind !== 'ok') return formError('La fattura non si legge in questo momento: riprova.');
  const payment = invoice.data.payments.find((item) => item.id === invoicePaymentId);
  const matches = [...new Set(payment?.reconciliation.matches.map((match) => match.matchId) ?? [])];
  if (matches.length !== 1) {
    return formError(
      matches.length === 0
        ? 'La rata non ha un abbinamento confermato: rileggi la pagina.'
        : 'La rata ha più abbinamenti: registrala dalla scheda della fattura, scegliendo data e conto.',
    );
  }
  const data = new FormData();
  data.set('invoicePaymentId', invoicePaymentId);
  data.set('action', 'paid');
  data.set('paymentMatchId', matches[0] as string);
  return send(data);
}

/** Collega il conto (o lo scollega, con la scelta vuota) a un conto di Fatture in Cloud. */
export async function linkBankAccountToFic(bankAccountId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<FicPaymentAccountsResponse>(bankAccountFicLinkSpec, form, `/bank-accounts/${segment(bankAccountId)}/fic-payment-account`, 'PUT');
  if (!result.ok) return result.state;
  refreshPages();
  return success(form.get('ficPaymentAccountId') ? 'Conto collegato a Fatture in Cloud.' : 'Collegamento tolto.');
}
