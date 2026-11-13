'use server';

// Server Actions di clienti e referenti: inoltrano all'API con il cookie del proprietario.
// L'API verifica la sessione a ogni chiamata: senza sessione risponde 401 e si torna a /login.
import type { ClientResponse, ContactResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import {
  clientCreateSpec,
  clientStatusSpec,
  clientUpdateSpec,
  contactCreateSpec,
  contactPrimarySpec,
  contactUpdateSpec,
} from '../../lib/crm-forms';
import { type FormState, success } from '../../lib/form-state';
import { refreshPages, segment, submitForm } from '../../lib/submit';

export async function createClient(form: FormData): Promise<FormState> {
  const result = await submitForm<ClientResponse>(clientCreateSpec, form, '/clients', 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/clienti/${segment(result.data.id)}?esito=creato`);
}

export async function updateClient(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ClientResponse>(clientUpdateSpec, form, `/clients/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  redirect(`/clienti/${segment(id)}?esito=salvato`);
}

/** Disattiva o riattiva (lo stato arriva dal modulo). */
export async function setClientStatus(id: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ClientResponse>(clientStatusSpec, form, `/clients/${segment(id)}`, 'PATCH');
  if (!result.ok) return result.state;
  refreshPages();
  return success('Stato del cliente aggiornato.');
}

export async function addContact(clientId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ContactResponse>(contactCreateSpec, form, `/clients/${segment(clientId)}/contacts`, 'POST');
  if (!result.ok) return result.state;
  refreshPages();
  return success(`Referente ${result.data.fullName} aggiunto.`);
}

export async function updateContact(clientId: string, contactId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ContactResponse>(
    contactUpdateSpec,
    form,
    `/clients/${segment(clientId)}/contacts/${segment(contactId)}`,
    'PATCH',
  );
  if (!result.ok) return result.state;
  refreshPages();
  return success('Referente aggiornato.');
}

export async function makePrimaryContact(clientId: string, contactId: string, form: FormData): Promise<FormState> {
  const result = await submitForm<ContactResponse>(
    contactPrimarySpec,
    form,
    `/clients/${segment(clientId)}/contacts/${segment(contactId)}`,
    'PATCH',
  );
  if (!result.ok) return result.state;
  refreshPages();
  return success(`${result.data.fullName} è il referente principale.`);
}
