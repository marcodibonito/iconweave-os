import type { AgentReportResponse, ListResponse, OpportunityDetailResponse, ServiceCatalogItemResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton, TextAreaField, TextField } from '../../../../../../components/form';
import { ProposalItemsEditor } from '../../../../../../components/proposal-items-editor';
import { ButtonLink, Card, Notice, PageHeader } from '../../../../../../components/ui';
import { WorkPage } from '../../../../../../components/work-page';
import { MODEL_TEXT_NOTE, reportHref } from '../../../../../../lib/agent-report-labels';
import { apiGet } from '../../../../../../lib/api-data';
import { canAddProposal } from '../../../../../../lib/crm-labels';
import { readDraftParam } from '../../../../../../lib/lead-qualification-labels';
import type { SearchParams } from '../../../../../../lib/list-params';
import { CATALOG_HREF, PROPOSAL_BODY_HINT, type CatalogChoice, newProposalHref, offerDraftUse, opportunityHref } from '../../../../../../lib/offer-draft-labels';
import { requireOwner } from '../../../../../../lib/session';
import { ServiceUnavailable } from '../../../../../service-unavailable';
import { addProposal } from '../../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuova versione dell’offerta · Iconweave OS' };

/** Tetto dell'elenco del listino (`MAX_LIMIT` dei contratti): oltre, il CMO non scrive bozze e l'elenco lo dice. */
const CATALOG_LIMIT = 1000;

export default async function NewProposalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const search = await searchParams;
  // Bozza del CMO (`?bozza=<rapporto>`): la pagina rilegge il rapporto dall'API e lo riverifica qui (completato, stessa
  // trattativa, controlli superati, voci ancora attive nel listino); le righe prendono l'importo dal listino, mai dal
  // modello. Solo il clic del proprietario salva la versione.
  const draftId = readDraftParam(search);
  const href = newProposalHref(id, draftId ?? undefined);
  const back = opportunityHref(id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<OpportunityDetailResponse>(`/opportunities/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const opportunity = result.data;
  const header = (
    <PageHeader eyebrow="Trattativa" title="Nuova versione dell’offerta" back={{ href: back, label: opportunity.title }} />
  );
  if (!canAddProposal(opportunity.stage)) {
    return (
      <WorkPage section="crm" header={header}>
        <Notice tone="error">La trattativa è chiusa: non riceve nuove versioni dell’offerta.</Notice>
      </WorkPage>
    );
  }
  const currency = opportunity.currency;
  const [catalogResult, draftResult] = await Promise.all([
    apiGet<ListResponse<ServiceCatalogItemResponse>>(`/service-catalog?active=true&currency=${encodeURIComponent(currency)}&limit=${CATALOG_LIMIT}`),
    draftId ? apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(draftId)}`) : Promise.resolve(null),
  ]);
  if (catalogResult.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  const catalog: CatalogChoice[] =
    catalogResult.kind === 'ok'
      ? catalogResult.data.items.map((item) => ({
          id: item.id,
          code: item.code,
          description: item.description,
          unit: item.unit,
          unitAmount: item.unitAmount,
          currency: item.currency,
          active: item.active,
          kind: item.kind,
          vatRate: item.vatRate,
          vatNature: item.vatNature,
        }))
      : [];
  const report = draftResult?.kind === 'ok' ? draftResult.data : null;
  const use = draftId
    ? catalogResult.kind === 'ok'
      ? offerDraftUse(report, opportunity.id, catalog, currency)
      : { usable: false as const, reason: 'Non riesco a leggere il listino adesso.' }
    : null;
  const draft = use?.usable ? use : null;
  const draftProblem =
    draftId && !draft ? (report === null ? 'Non riesco a leggere la bozza del CMO (o non è di questa azienda).' : use && !use.usable ? use.reason : null) : null;
  const latest = opportunity.proposals.at(-1);
  const nextVersion = opportunity.proposals.length + 1;

  return (
    <WorkPage section="crm" header={header}>
      <Card title={`Versione ${nextVersion}`}>
        {draft && draftId && (
          <Notice>
            Oggetto, testo e righe vengono dalla <Link href={reportHref(draftId)}>bozza d’offerta del CMO</Link>. {MODEL_TEXT_NOTE} Gli importi delle righe
            sono quelli del listino, non del modello. Rileggi e correggi: la versione nasce solo quando salvi, come bozza.
          </Notice>
        )}
        {draftProblem && <Notice tone="error">{`La bozza del CMO non si usa: ${draftProblem} Il modulo è vuoto.`}</Notice>}
        {catalogResult.kind === 'error' && <Notice tone="error">{`Non riesco a leggere il listino: ${catalogResult.message}`}</Notice>}
        {catalogResult.kind === 'ok' && catalogResult.data.total > catalogResult.data.items.length && (
          <Notice>{`Il listino in ${currency} ha ${catalogResult.data.total} voci attive: qui si scelgono le prime ${catalogResult.data.items.length}.`}</Notice>
        )}
        <ActionForm action={addProposal.bind(null, opportunity.id)} spec="proposalCreate" label={`Versione ${nextVersion} dell'offerta`}>
          <p className="ui-form-note">
            Nasce come bozza; le versioni precedenti restano come sono. Il sistema non invia nulla. Le voci si scelgono dal{' '}
            <Link href={CATALOG_HREF}>listino</Link>.
          </p>
          <div className="ui-form-grid">
            <TextField name="subject" label="Oggetto" wide maxLength={250} defaultValue={draft?.subject ?? null} hint="Una riga." />
            <TextAreaField name="body" label="Testo dell’offerta" rows={10} maxLength={20_000} defaultValue={draft?.body ?? null} hint={PROPOSAL_BODY_HINT} />
          </div>
          <h3 className="report-subtitle">Righe</h3>
          <ProposalItemsEditor catalog={catalog} currency={currency} initialRows={draft?.rows ?? []} />
          <div className="ui-form-grid">
            <TextField
              name="amount"
              label="Importo"
              inputMode="decimal"
              hint="Solo senza righe, per esempio 1.250,00. Con le righe lo calcola il sistema: se lo scrivi deve coincidere."
            />
            <TextField name="currency" label="Valuta" defaultValue={latest?.currency ?? currency} hint={`Codice di 3 lettere. Il listino qui è in ${currency}.`} maxLength={3} />
            <TextField name="validUntil" label="Valida fino al" type="date" />
            <TextField name="documentRef" label="Documento" hint="Percorso o indirizzo del PDF dell'offerta." maxLength={500} />
          </div>
          <FormActions>
            <SubmitButton>Crea la bozza</SubmitButton>
            <ButtonLink href={back}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
