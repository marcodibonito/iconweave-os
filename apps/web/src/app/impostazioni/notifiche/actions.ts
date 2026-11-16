'use server';

// Server Actions delle notifiche Telegram: preferenze (sostituzione completa con la versione mostrata) e avviso di
// prova. Inoltrano all'API con il cookie del proprietario; l'invio lo fa il worker, tramite il Governor e il Tool
// Gateway. Nessuna di queste azioni parla con Telegram.
import type { NotificationResponse, NotificationSettingsResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { apiSend } from '../../../lib/api-data';
import { prepare } from '../../../lib/crm-forms';
import { type FormState, success } from '../../../lib/form-state';
import { notificationSettingsSpec } from '../../../lib/notification-forms';
import { refreshPages } from '../../../lib/submit';

const BASE = '/impostazioni/notifiche';

/**
 * Preferenze. Salvate, o già cambiate da un'altra parte (409 sulla versione): la pagina si ricarica con quelle vere
 * (il modulo riparte dai valori salvati) e dice l'esito in parole. Gli altri errori restano accanto ai campi.
 */
export async function saveNotificationSettings(form: FormData): Promise<FormState> {
  const prepared = prepare(notificationSettingsSpec, form);
  if (!prepared.ok) return prepared.state;
  const result = await apiSend<NotificationSettingsResponse>('/notifications/settings', 'PUT', prepared.input, { fields: notificationSettingsSpec.fields });
  if (!result.ok) {
    if (result.code !== 'NOTIFICATION_SETTINGS_VERSION_CONFLICT') return result.state;
    refreshPages();
    redirect(`${BASE}?esito=preferenze-in-conflitto`);
  }
  refreshPages();
  redirect(`${BASE}?esito=preferenze-salvate`);
}

/** Avviso di prova: accodato; parte al prossimo giro del worker, entro un minuto. */
export async function sendTestNotification(): Promise<FormState> {
  const result = await apiSend<NotificationResponse>('/notifications/test', 'POST', {}, { fields: [] });
  // Anche con un 409 (già in attesa, non configurato) la pagina si ricarica con lo stato vero.
  refreshPages();
  if (!result.ok) return result.state;
  return success('Notifica di prova accodata: arriva entro un minuto.');
}
