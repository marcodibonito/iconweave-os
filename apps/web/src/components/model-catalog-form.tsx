'use client';

// Nuova voce del catalogo dei modelli: i campi cambiano con la strada (Bedrock chiede la regione AWS, l'API diretta
// no). La regione in cui il modello tratta i dati non si sceglie: la calcola il sistema dalla strada, dal modello e
// dalla regione AWS. Strada, identificativo e configurazione non si cambiano dopo: un modello diverso è una voce nuova.
import { MODEL_PRICE_CURRENCY_VALUES, MODEL_RETENTION_VALUES, MODEL_ROUTE_VALUES } from '@iconweave/contracts';
import { useState } from 'react';
import type { FormState } from '../lib/form-state';
import { RETENTION_TEXT, ROUTE_TEXT } from '../lib/model-labels';
import { ActionForm, CheckboxField, DialogCancel, FieldGroup, FormActions, SelectField, SubmitButton, TextField } from './form';

const ROUTE_OPTIONS = MODEL_ROUTE_VALUES.map((value) => ({ value, label: ROUTE_TEXT[value] }));
const RETENTION_OPTIONS = MODEL_RETENTION_VALUES.map((value) => ({ value, label: RETENTION_TEXT[value] }));
const CURRENCY_OPTIONS = MODEL_PRICE_CURRENCY_VALUES.map((value) => ({ value, label: value }));

export function ModelCatalogCreateForm({ action, today }: { action: (form: FormData) => Promise<FormState>; today: string }) {
  const [route, setRoute] = useState('');
  return (
    <ActionForm action={action} spec="modelCatalogCreate" label="Nuova voce del catalogo">
      <p className="ui-form-note">
        La regione in cui il modello tratta i dati la calcola il sistema dalla strada, dal modello e dalla regione AWS: non si
        sceglie. Strada, identificativo del modello e regione AWS non si cambiano dopo: per un modello diverso si crea una voce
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
          hint="Come lo chiama il fornitore, per esempio claude-opus-5-5 oppure, su Bedrock, eu.anthropic.…"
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
      </FieldGroup>
      <FieldGroup legend="Condizioni del fornitore">
        <SelectField name="retention" label="Conservazione dei dati" required options={RETENTION_OPTIONS} placeholder="Scegli" />
        <SelectField name="priceCurrency" label="Valuta dei prezzi" required options={CURRENCY_OPTIONS} placeholder="Scegli" />
        <TextField name="inputPricePerMTok" label="Prezzo in ingresso per milione di token" required inputMode="decimal" hint="Per esempio 3,00" />
        <TextField name="outputPricePerMTok" label="Prezzo in uscita per milione di token" required inputMode="decimal" hint="Per esempio 15,00" />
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
