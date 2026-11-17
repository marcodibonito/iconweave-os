'use client';

// Nuova voce del catalogo dei modelli: i campi cambiano con la strada (Bedrock chiede la regione AWS, OpenAI e OpenRouter
// l'endpoint, l'API diretta, LM Studio e ChatGPT con l'abbonamento niente: per gli ultimi due una nota e prezzi proposti a 0). La regione in cui il modello tratta i dati non si sceglie: la calcola il
// sistema dalla strada, dal modello e dalla configurazione. Strada, identificativo e configurazione non si cambiano dopo:
// un modello diverso è una voce nuova. Nessun indirizzo si scrive qui: quelli di OpenAI e OpenRouter sono fissati dal
// codice, quello di LM Studio lo indica il worker.
import {
  isModelEndpointRoute,
  MODEL_ENDPOINT_VALUES,
  MODEL_PRICE_CURRENCY_VALUES,
  MODEL_RETENTION_VALUES,
  MODEL_ROUTE_VALUES,
  type ModelRouteValue,
} from '@iconweave/contracts';
import { useState } from 'react';
import type { FormState } from '../lib/form-state';
import {
  CHATGPT_NOTE,
  CHATGPT_PLAN_NOTES,
  ENDPOINT_HELP,
  ENDPOINT_TEXT,
  LMSTUDIO_NOTE,
  MODEL_ID_HINT,
  MODEL_ID_HINT_ANY,
  proposedPrice,
  proposedPriceHint,
  RETENTION_TEXT,
  ROUTE_TEXT,
} from '../lib/model-labels';
import { ActionForm, CheckboxField, DialogCancel, FieldGroup, FormActions, SelectField, SubmitButton, TextField } from './form';

const ROUTE_OPTIONS = MODEL_ROUTE_VALUES.map((value) => ({ value, label: ROUTE_TEXT[value] }));
const ENDPOINT_OPTIONS = MODEL_ENDPOINT_VALUES.map((value) => ({ value, label: ENDPOINT_TEXT[value] }));
const RETENTION_OPTIONS = MODEL_RETENTION_VALUES.map((value) => ({ value, label: RETENTION_TEXT[value] }));
const CURRENCY_OPTIONS = MODEL_PRICE_CURRENCY_VALUES.map((value) => ({ value, label: value }));

const isRoute = (value: string): value is ModelRouteValue => (MODEL_ROUTE_VALUES as readonly string[]).includes(value);

export function ModelCatalogCreateForm({ action, today }: { action: (form: FormData) => Promise<FormState>; today: string }) {
  const [route, setRoute] = useState('');
  const price = proposedPrice(route);
  const priceHint = proposedPriceHint(route);
  return (
    <ActionForm action={action} spec="modelCatalogCreate" label="Nuova voce del catalogo">
      <p className="ui-form-note">
        La regione in cui il modello tratta i dati la calcola il sistema dalla strada, dal modello e dalla configurazione: non si
        sceglie. Strada, identificativo del modello e configurazione non si cambiano dopo: per un modello diverso si crea una voce
        nuova.
      </p>
      <FieldGroup legend="Modello">
        <TextField name="key" label="Chiave" required maxLength={60} hint="Minuscole, cifre e trattini, per esempio opus-api." />
        <TextField name="label" label="Nome" required maxLength={200} hint="Come compare nelle scelte, per esempio Opus 5.5 (API diretta)." />
        <SelectField name="route" label="Strada" required options={ROUTE_OPTIONS} placeholder="Scegli la strada" onValueChange={setRoute} />
        <TextField
          name="modelId"
          label="Identificativo del modello"
          required
          maxLength={200}
          hint={isRoute(route) ? MODEL_ID_HINT[route] : MODEL_ID_HINT_ANY}
        />
        {route === 'anthropic_bedrock' && (
          <TextField
            name="routeConfig.awsRegion"
            label="Regione AWS"
            required
            maxLength={40}
            hint="Per esempio eu-central-1 (Francoforte). I dati restano in UE solo con una regione eu- e un modello anthropic.… o eu.anthropic.…"
          />
        )}
        {(route === 'openai' || route === 'openrouter') && (
          <SelectField
            key={`endpoint-${route}`}
            name="routeConfig.endpoint"
            label="Endpoint"
            required
            options={ENDPOINT_OPTIONS}
            placeholder="Scegli l'endpoint"
            hint={ENDPOINT_HELP[route]}
          />
        )}
        {route === 'lmstudio' && <p className="ui-form-note">{LMSTUDIO_NOTE}</p>}
        {route === 'openai' && <p className="ui-form-note">{CHATGPT_NOTE}</p>}
        {route === 'openai_chatgpt' && (
          <ul className="ui-form-note model-plan-notes" aria-label="ChatGPT con l’abbonamento: che cosa sapere">
            {CHATGPT_PLAN_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {isModelEndpointRoute(route) && (
          <p className="ui-form-note">L&apos;indirizzo dell&apos;endpoint è fissato dal codice: nella voce non si scrive mai un indirizzo.</p>
        )}
      </FieldGroup>
      <FieldGroup legend="Condizioni del fornitore">
        <SelectField name="retention" label="Conservazione dei dati" required options={RETENTION_OPTIONS} placeholder="Scegli" />
        <SelectField name="priceCurrency" label="Valuta dei prezzi" required options={CURRENCY_OPTIONS} placeholder="Scegli" />
        {/* La chiave cambia con la proposta: passando a LM Studio o a ChatGPT con l'abbonamento i prezzi ripartono da 0, sempre modificabili. */}
        <TextField
          key={`in-${price ?? 'none'}`}
          name="inputPricePerMTok"
          label="Prezzo in ingresso per milione di token"
          required
          inputMode="decimal"
          defaultValue={price ?? undefined}
          hint={priceHint ?? 'Per esempio 3,00'}
        />
        <TextField
          key={`out-${price ?? 'none'}`}
          name="outputPricePerMTok"
          label="Prezzo in uscita per milione di token"
          required
          inputMode="decimal"
          defaultValue={price ?? undefined}
          hint={price === null ? 'Per esempio 15,00' : 'Proposto 0, come quello in ingresso.'}
        />
        <TextField name="pricesAsOf" label="Prezzi al" type="date" required defaultValue={today} />
        <CheckboxField name="dpa" label="DPA firmato con il fornitore" hint="Lo dichiari tu: il sistema non lo verifica." />
      </FieldGroup>
      <FieldGroup legend="Capacità">
        <TextField name="capabilities.maxContextTokens" label="Contesto massimo in token" required inputMode="numeric" hint="Per esempio 200000" />
        <CheckboxField name="capabilities.structuredOutput" label="Risposte strutturate (uscita con schema)" hint="Alcuni compiti la chiedono." />
      </FieldGroup>
      <FormActions>
        <DialogCancel />
        <SubmitButton pendingLabel="Salvataggio…">Aggiungi al catalogo</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
