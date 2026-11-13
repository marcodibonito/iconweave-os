// Letture del governo delle azioni condivise tra le pagine (una sola chiamata per richiesta).
import type { AgentResponse, EmergencyStopResponse, ListResponse, PolicyResponse } from '@iconweave/contracts';
import { cache } from 'react';
import { apiGet } from './api-data';

/** Stato dell'arresto di emergenza, letto dall'API a ogni caricamento: lo usano la fascia di avviso e Impostazioni. */
export const getEmergencyStop = cache(() => apiGet<EmergencyStopResponse>('/company/emergency-stop'));

/** Policy vigente (versione e permessi). */
export const getPolicy = cache(() => apiGet<PolicyResponse>('/policy'));

/** Agenti registrati nell'azienda. */
export const getAgents = cache(() => apiGet<ListResponse<AgentResponse>>('/agents'));
