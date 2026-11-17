import { MODEL_PRICE_CURRENCY_VALUES, MODEL_RETENTION_VALUES, type ModelCatalogEntryResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ActionForm, CheckboxField, FieldGroup, FormActions, SelectField, SubmitButton, TextField } from '../../../../../components/form';
import { ModelsNav, RegionPill } from '../../../../../components/models';
import { Card, DataList, Notice, Pill } from '../../../../../components/ui';
import { apiGet } from '../../../../../lib/api-data';
import { formatDateTime } from '../../../../../lib/format';
import type { SearchParams } from '../../../../../lib/list-params';
import {
  AUTHOR_TEXT,
  capabilitiesText,
  CHATGPT_NOTE,
  CHATGPT_PLAN_NOTES,
  deactivateMessage,
  ENDPOINT_TEXT,
  entryConnectionText,
  pricesText,
  regionReason,
  RETENTION_TEXT,
  ROUTE_TEXT,
  usedByText,
} from '../../../../../lib/model-labels';
import { CATALOG_OUTCOMES, readOutcome } from '../../../../../lib/model-forms';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { SettingsFrame } from '../../../settings-frame';
import { setCatalogEntryActive, updateCatalogEntry } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Voce del catalogo dei modelli · Impostazioni · Iconweave OS' };

const BACK = { href: '/impostazioni/modelli/catalogo', label: 'Catalogo dei modelli' };

export default async function ModelCatalogEntryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/impostazioni/modelli/catalogo/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ModelCatalogEntryResponse>(`/models/catalog/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="modelli" title="Voce del catalogo" back={BACK}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const entry = result.data;
  const connection = entryConnectionText(entry);
  const outcome = readOutcome(CATALOG_OUTCOMES, (await searchParams).esito);

  return (
    <SettingsFrame
      tab="modelli"
      title={entry.label}
      back={BACK}
      meta={
        <>
          {entry.active ? <Pill tone="success">Attiva</Pill> : <Pill tone="neutral">Disattivata</Pill>}
          <RegionPill region={entry.region} />
          <span>Versione {entry.version}</span>
        </>
      }
    >
      <ModelsNav active="catalogo" />
      {outcome && <Notice tone={CATALOG_OUTCOMES[outcome].tone}>{CATALOG_OUTCOMES[outcome].text}</Notice>}
      <div className="grid">
        <Card title="Voce" className="span-6">
          <DataList
            items={[
              { label: 'Chiave', value: <code className="gov-code">{entry.key}</code> },
              { label: 'Strada', value: ROUTE_TEXT[entry.route] },
              { label: 'Identificativo del modello', value: <code className="gov-code">{entry.modelId}</code> },
              ...(entry.route === 'anthropic_bedrock' ? [{ label: 'Regione AWS', value: entry.routeConfig.awsRegion ?? 'Non indicata' }] : []),
              ...(entry.route === 'openai' || entry.route === 'openrouter'
                ? [{ label: 'Endpoint', value: entry.endpoint ? ENDPOINT_TEXT[entry.endpoint] : 'Non valido' }]
                : []),
              ...(entry.route === 'lmstudio' ? [{ label: 'Server', value: 'Locale, sul Mac del worker (indirizzo indicato dal worker, solo sullo stesso computer)' }] : []),
              {
                label: 'Regione dei dati',
                value: (
                  <>
                    <RegionPill region={entry.region} /> {regionReason(entry)} Calcolata dal sistema, non si sceglie.
                  </>
                ),
              },
              {
                label: 'Collegamento',
                value: (
                  <>
                    <Pill tone={connection.tone}>{connection.label}</Pill> {connection.text}
                  </>
                ),
              },
              { label: 'Conservazione', value: RETENTION_TEXT[entry.retention] },
              { label: 'DPA', value: entry.dpa ? 'Firmato (dichiarato)' : 'Non firmato' },
              { label: 'Prezzi', value: pricesText(entry) },
              { label: 'Capacità', value: capabilitiesText(entry.capabilities) },
              { label: 'Chi la usa', value: usedByText(entry.usedBy) },
              { label: 'Creata', value: `${AUTHOR_TEXT}, ${formatDateTime(entry.createdAt)}` },
              { label: 'Ultima modifica', value: formatDateTime(entry.updatedAt) },
            ]}
          />
          <p className="card-note">
            Strada, identificativo del modello e configurazione (regione AWS o endpoint) non si cambiano: per un modello diverso crea una
            voce nuova nel catalogo.
          </p>
          {entry.route === 'openai' && <p className="card-note">{CHATGPT_NOTE}</p>}
          {entry.route === 'openai_chatgpt' && (
            <ul className="card-note model-plan-notes" aria-label="ChatGPT con l’abbonamento: che cosa sapere">
              {CHATGPT_PLAN_NOTES.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={entry.active ? 'Disattiva' : 'Riattiva'} className="span-6">
          <ActionForm
            key={`active-${entry.version}`}
            action={setCatalogEntryActive.bind(null, entry.id)}
            spec="modelCatalogActive"
            label={entry.active ? 'Disattiva la voce' : 'Riattiva la voce'}
            confirm={
              entry.active
                ? { title: 'Disattivare la voce?', message: deactivateMessage(entry.label, entry.usedBy), confirmLabel: 'Disattiva', danger: entry.usedBy.length > 0 }
                : { title: 'Riattivare la voce?', message: `${entry.label} tornerà tra le voci da scegliere.`, confirmLabel: 'Riattiva' }
            }
          >
            <p className="card-note">
              {entry.active
                ? entry.usedBy.length > 0
                  ? `In uso da ${usedByText(entry.usedBy)}: disattivandola le loro chiamate su questa voce sarebbero negate.`
                  : 'Non la usa nessun agente: disattivandola non compare più tra le scelte.'
                : 'Disattivata: non compare tra le scelte. Riattivandola torna disponibile.'}
            </p>
            <input type="hidden" name="expectedVersion" value={entry.version} />
            <input type="hidden" name="active" value={entry.active ? 'false' : 'true'} />
            <FormActions>
              <SubmitButton variant={entry.active ? 'secondary' : 'primary'} pendingLabel="Salvataggio…">
                {entry.active ? 'Disattiva la voce' : 'Riattiva la voce'}
              </SubmitButton>
            </FormActions>
          </ActionForm>
        </Card>

        <Card title="Modifica" className="span-12">
          <ActionForm key={`edit-${entry.version}`} action={updateCatalogEntry.bind(null, entry.id)} spec="modelCatalogUpdate" label="Modifica la voce">
            <input type="hidden" name="expectedVersion" value={entry.version} />
            <FieldGroup legend="Nome e condizioni del fornitore">
              <TextField name="label" label="Nome" required maxLength={200} defaultValue={entry.label} />
              <SelectField
                name="retention"
                label="Conservazione dei dati"
                required
                options={MODEL_RETENTION_VALUES.map((value) => ({ value, label: RETENTION_TEXT[value] }))}
                defaultValue={entry.retention}
              />
              <TextField name="inputPricePerMTok" label="Prezzo in ingresso per milione di token" required inputMode="decimal" defaultValue={entry.inputPricePerMTok.replace('.', ',')} />
              <TextField name="outputPricePerMTok" label="Prezzo in uscita per milione di token" required inputMode="decimal" defaultValue={entry.outputPricePerMTok.replace('.', ',')} />
              <SelectField
                name="priceCurrency"
                label="Valuta dei prezzi"
                required
                options={MODEL_PRICE_CURRENCY_VALUES.map((value) => ({ value, label: value }))}
                defaultValue={entry.priceCurrency}
              />
              <TextField name="pricesAsOf" label="Prezzi al" type="date" required defaultValue={entry.pricesAsOf} />
              <CheckboxField name="dpa" label="DPA firmato con il fornitore" defaultChecked={entry.dpa} hint="Lo dichiari tu: il sistema non lo verifica." />
            </FieldGroup>
            <FieldGroup legend="Capacità">
              <TextField name="capabilities.maxContextTokens" label="Contesto massimo in token" required inputMode="numeric" defaultValue={String(entry.capabilities.maxContextTokens)} />
              <CheckboxField name="capabilities.structuredOutput" label="Risposte strutturate (uscita con schema)" defaultChecked={entry.capabilities.structuredOutput} />
            </FieldGroup>
            <FormActions>
              <SubmitButton pendingLabel="Salvataggio…">Salva la voce</SubmitButton>
            </FormActions>
          </ActionForm>
        </Card>
      </div>
    </SettingsFrame>
  );
}
