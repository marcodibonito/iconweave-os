'use server';

// Server Actions dell'invio di email: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi
// dei contratti. Nessuna di queste invia: creare una email (o un sollecito) crea la richiesta di consenso; la decisione
// resta nella scheda della richiesta, l'invio lo fa il worker dopo l'approvazione. L'API resta l'autorità su
// destinatario, oggetto, testo, modello e permessi.
import type {
  OutboundEmailCreateResponse,
  PaymentReminderPrepareResponse,
  PaymentReminderPreviewResponse,
  ReminderTemplateResponse,
} from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../lib/api-data';
import { prepare } from '../../lib/crm-forms';
import { type FormResultRow, type FormState, formError, success } from '../../lib/form-state';
import {
  outboundEmailCreateSpec,
  outboundEmailField,
  paymentReminderPrepareSpec,
  reminderTemplateConfirmSpec,
  reminderTemplateUpdateSpec,
} from '../../lib/outbound-email-forms';
import { isUuid, REMINDER_OUTCOME } from '../../lib/outbound-email-labels';
import { refreshPages, segment, submitForm } from '../../lib/submit';

/**
 * Email scritta dal proprietario: diventa una richiesta di consenso (non parte). Riuscita ⇒ la scheda della richiesta,
 * con l'esito che lo ripete. Negata dal Governor ⇒ il messaggio in cima al modulo con la regola, per i rimandi giusti;
 * ciò che è stato scritto resta nel modulo.
 */
export async function createOutboundEmail(form: FormData): Promise<FormState> {
  const result = await submitForm<OutboundEmailCreateResponse>(outboundEmailCreateSpec, form, '/outbound-emails', 'POST', outboundEmailField);
  if (!result.ok) {
    if (result.code === 'OUTBOUND_EMAIL_DENIED') {
      const state: FormState = { ...result.state, errorCode: result.code };
      if (result.ruleCode !== undefined) state.ruleCode = result.ruleCode;
      return state;
    }
    return result.state;
  }
  refreshPages();
  redirect(`/approvazioni/${segment(result.data.approvalId)}?esito=email-preparata`);
}

export type PreviewResult = { ok: true; data: PaymentReminderPreviewResponse } | { ok: false; message: string };

/** Anteprima del sollecito di un cliente: oggetto, testo e rate esatti, calcolati dall'API. Non crea nulla. */
export async function previewReminder(clientId: string): Promise<PreviewResult> {
  if (!isUuid(clientId)) return { ok: false, message: 'Cliente non riconosciuto.' };
  const result = await apiSend<PaymentReminderPreviewResponse>('/payment-reminders/preview', 'POST', { clientId }, { fields: [] });
  if (result.ok) return { ok: true, data: result.data };
  return { ok: false, message: result.state.formError ?? Object.values(result.state.fieldErrors)[0] ?? 'Anteprima non disponibile.' };
}

/**
 * Solleciti per i clienti scelti: uno per cliente, ognuno con la sua richiesta di consenso. L'esito arriva cliente per
 * cliente; un rifiuto dell'intero lotto (modello non confermato, un sollecito già in attesa) ricarica la pagina e lo
 * dice in parole, senza ritentare.
 */
export async function prepareReminders(names: Readonly<Record<string, string>>, form: FormData): Promise<FormState> {
  const prepared = prepare(paymentReminderPrepareSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<PaymentReminderPrepareResponse>('/payment-reminders', 'POST', prepared.input, { fields: paymentReminderPrepareSpec.fields });
  if (!result.ok) {
    if (result.status === 409 && result.code === 'TEMPLATE_NOT_CONFIRMED') {
      refreshPages();
      redirect('/posta/solleciti?esito=modello-non-confermato');
    }
    if (result.status === 409 && result.code === 'REMINDER_PENDING') {
      refreshPages();
      redirect('/posta/solleciti?esito=sollecito-in-attesa');
    }
    return result.state;
  }
  refreshPages();
  const rows: FormResultRow[] = result.data.results.map((item) => {
    const outcome = REMINDER_OUTCOME[item.outcome] ?? { label: item.outcome, tone: 'info' as const };
    const approvalId = item.email?.approvalId;
    const row: FormResultRow = {
      key: item.clientId,
      tone: outcome.tone,
      title: `${names[item.clientId] ?? 'Cliente'}: ${outcome.label}`,
      text: item.ruleCode ? `${item.message} (regola ${item.ruleCode})` : item.message,
    };
    if (approvalId && isUuid(approvalId)) {
      row.href = `/approvazioni/${segment(approvalId)}`;
      row.hrefLabel = item.outcome === 'created' ? 'Apri la richiesta di consenso' : 'Apri la richiesta in attesa';
    }
    return row;
  });
  const created = result.data.results.filter((item) => item.outcome === 'created').length;
  const message =
    created === 0
      ? 'Nessun sollecito preparato: l’esito per ciascun cliente è qui sotto.'
      : `${created === 1 ? 'Un sollecito preparato' : `${created} solleciti preparati`}: ${created === 1 ? 'è una richiesta' : 'sono richieste'} di consenso, niente è partito. Approvali uno per uno dalla richiesta.`;
  return { ...success(message), results: rows };
}

/** Nuova versione del modello: non è in uso finché non la confermi. Versione cambiata nel frattempo ⇒ si ricarica. */
export async function saveReminderTemplate(form: FormData): Promise<FormState> {
  const result = await submitForm<ReminderTemplateResponse>(reminderTemplateUpdateSpec, form, '/mail/templates/payment-reminder', 'PUT');
  if (!result.ok) {
    if (result.code === 'TEMPLATE_VERSION_CONFLICT') {
      refreshPages();
      redirect('/posta/solleciti/modello?esito=conflitto');
    }
    return result.state;
  }
  refreshPages();
  redirect('/posta/solleciti/modello?esito=salvato');
}

/** Conferma dell'ultima versione (o del predefinito proposto, con versione 0). */
export async function confirmReminderTemplate(form: FormData): Promise<FormState> {
  const prepared = prepare(reminderTemplateConfirmSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<ReminderTemplateResponse>('/mail/templates/payment-reminder/confirm', 'POST', prepared.input, { fields: [] });
  if (!result.ok) {
    if (result.code === 'TEMPLATE_VERSION_CONFLICT') {
      refreshPages();
      redirect('/posta/solleciti/modello?esito=conflitto');
    }
    return result.state.status === 'error' ? result.state : formError('Conferma non riuscita.');
  }
  refreshPages();
  redirect('/posta/solleciti/modello?esito=confermato');
}
