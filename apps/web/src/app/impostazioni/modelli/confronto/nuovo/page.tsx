import type {
  ListResponse,
  ModelCatalogEntryResponse,
  ModelComparisonCasesResponse,
  ModelComparisonPreviewResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { StartComparisonForm } from '../../../../../components/model-comparison-forms';
import { EntryBriefText } from '../../../../../components/model-comparisons';
import { ModelsNav } from '../../../../../components/models';
import { Card, DataTable, Notice, Pill } from '../../../../../components/ui';
import { apiGet, apiSend } from '../../../../../lib/api-data';
import { LOOKUP_LIMIT, type SearchParams } from '../../../../../lib/list-params';
import { eurText } from '../../../../../lib/model-budget-labels';
import { ENTRY_BLOCKER_TEXT, GLOBAL_BLOCKER_TEXT, NEW_COMPARISON_HREF, WARNING_TEXT } from '../../../../../lib/model-comparison-labels';
import { readComparisonChoice } from '../../../../../lib/model-comparison-forms';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { SettingsFrame } from '../../../settings-frame';
import { startComparison } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo confronto tra modelli · Impostazioni · Iconweave OS' };

const BACK = { href: '/impostazioni/modelli/confronto', label: 'Confronto tra modelli' };

export default async function NewComparisonPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={NEW_COMPARISON_HREF} />;
  const choice = readComparisonChoice(await searchParams);
  const [cases, catalog] = await Promise.all([
    apiGet<ModelComparisonCasesResponse>('/models/comparisons/cases'),
    apiGet<ListResponse<ModelCatalogEntryResponse>>(`/models/catalog?limit=${LOOKUP_LIMIT}&active=true`),
  ]);
  if (cases.kind === 'unreachable' || cases.kind === 'not-found' || catalog.kind === 'unreachable') return <ServiceUnavailable retryHref={NEW_COMPARISON_HREF} />;
  if (cases.kind === 'error') {
    return (
      <SettingsFrame tab="modelli" title="Nuovo confronto" back={BACK}>
        <Notice tone="error">{cases.message}</Notice>
      </SettingsFrame>
    );
  }
  const entries = catalog.kind === 'ok' ? catalog.data.items : [];
  const ready = choice.entryIds.length >= cases.data.minEntries && choice.caseKeys.length > 0;
  const preview = ready
    ? await apiSend<ModelComparisonPreviewResponse>('/models/comparisons/preview', 'POST', choice, { fields: [] })
    : null;
  const caseLabel = (key: string) => cases.data.cases.find((c) => c.key === key)?.label ?? key;

  return (
    <SettingsFrame tab="modelli" title="Nuovo confronto" back={BACK}>
      <ModelsNav active="confronto" />
      <div className="grid">
        <Card title="1. Voci e casi" className="span-12">
          <p className="card-note">
            Da {cases.data.minEntries} a {cases.data.maxEntries} voci attive del catalogo e almeno un caso. Ogni caso ha due ingressi
            inventati: ogni voce risponde a ciascuno, con le stesse istruzioni. Dati di classe pubblica, nessun dato aziendale.
          </p>
          {catalog.kind === 'error' && <Notice tone="error">{catalog.message}</Notice>}
          <form method="get" action={NEW_COMPARISON_HREF} className="ui-form" aria-label="Scelta di voci e casi">
            <fieldset className="ui-fieldset">
              <legend className="ui-legend">Voci del catalogo</legend>
              {entries.length === 0 ? (
                <p className="card-note">
                  Nessuna voce attiva: aggiungile dal <Link href="/impostazioni/modelli/catalogo">Catalogo</Link>.
                </p>
              ) : (
                <div className="ui-form-grid">
                  {entries.map((entry) => (
                    <span key={entry.id} className="ui-field ui-field-wide">
                      <span className="ui-checkbox">
                        <input id={`voce-${entry.id}`} type="checkbox" name="voce" value={entry.id} defaultChecked={choice.entryIds.includes(entry.id)} />
                        <label htmlFor={`voce-${entry.id}`}>
                          <EntryBriefText entry={{ ...entry, active: true }} />
                        </label>
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </fieldset>
            <fieldset className="ui-fieldset">
              <legend className="ui-legend">Casi</legend>
              <div className="ui-form-grid">
                {cases.data.cases.map((c) => (
                  <span key={c.key} className="ui-field ui-field-wide">
                    <span className="ui-checkbox">
                      <input id={`caso-${c.key}`} type="checkbox" name="caso" value={c.key} defaultChecked={choice.caseKeys.includes(c.key)} />
                      <label htmlFor={`caso-${c.key}`}>{c.label}</label>
                    </span>
                    <p className="ui-hint">{c.description}</p>
                  </span>
                ))}
                {cases.data.unavailable.map((c) => (
                  <span key={c.key} className="ui-field ui-field-wide">
                    <span className="ui-checkbox">
                      <input id={`caso-${c.key}`} type="checkbox" disabled aria-describedby={`caso-${c.key}-perche`} />
                      <label htmlFor={`caso-${c.key}`}>
                        {c.label} <Pill tone="neutral">Non disponibile</Pill>
                      </label>
                    </span>
                    <p id={`caso-${c.key}-perche`} className="ui-hint">
                      {c.reason}
                    </p>
                  </span>
                ))}
              </div>
            </fieldset>
            <div className="ui-form-actions">
              <button type="submit" className="ui-button ui-button-secondary">
                Calcola il costo massimo
              </button>
            </div>
          </form>
        </Card>

        <Card title="2. Costo e partenza" className="span-12">
          {!ready ? (
            <p className="card-note">Scegli almeno {cases.data.minEntries} voci e un caso, poi «Calcola il costo massimo».</p>
          ) : preview === null || !preview.ok ? (
            <Notice tone="error">{preview?.ok === false ? (preview.state.formError ?? 'Anteprima non disponibile.') : 'Anteprima non disponibile.'}</Notice>
          ) : (
            <PreviewBody preview={preview.data} proposedCapEur={cases.data.proposedCapEur} caseLabel={caseLabel} />
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

function PreviewBody({
  preview,
  proposedCapEur,
  caseLabel,
}: {
  preview: ModelComparisonPreviewResponse;
  proposedCapEur: string;
  caseLabel: (key: string) => string;
}) {
  return (
    <>
      {preview.blockers.map((blocker) => (
        <Notice key={blocker} tone="error">
          {GLOBAL_BLOCKER_TEXT[blocker]}{' '}
          {blocker === 'BUDGET_NOT_SET' ? <Link href="/impostazioni/modelli/spesa">Tetto di spesa</Link> : <Link href="/impostazioni">Arresto e stato</Link>}
        </Notice>
      ))}
      {preview.warnings.map((warning) => (
        <Notice key={warning} tone="info">
          {WARNING_TEXT[warning]}
        </Notice>
      ))}
      <DataTable
        rows={preview.entries}
        rowKey={(row) => row.entry.id}
        caption="Costo massimo per voce: ogni chiamata al massimo dei token, al centesimo per eccesso"
        columns={[
          { header: 'Voce', primary: true, cell: (row) => <EntryBriefText entry={row.entry} /> },
          { header: 'Chiamate', numeric: true, cell: (row) => String(row.calls) },
          { header: 'Costo massimo', numeric: true, cell: (row) => eurText(row.maxCostEur) },
          { header: 'Chiamata più cara', numeric: true, cell: (row) => eurText(row.maxCallCostEur) },
          {
            header: 'Può partire?',
            cell: (row) =>
              row.blockers.length === 0 ? (
                <Pill tone="success">Sì</Pill>
              ) : (
                <span className="model-candidate">
                  <Pill tone="danger">No</Pill>
                  {row.blockers.map((blocker) => (
                    <span key={blocker} className="gov-when-kind">
                      {ENTRY_BLOCKER_TEXT[blocker]}
                    </span>
                  ))}
                </span>
              ),
          },
        ]}
      />
      <p className="card-note">
        {preview.calls} chiamate in tutto, costo massimo {eurText(preview.maxCostEur)}
        {preview.budget.configured
          ? `; nel tetto di spesa restano ${eurText(preview.budget.monthRemainingEur)} nel mese e ${eurText(preview.budget.dayRemainingEur)} oggi.`
          : '.'}{' '}
        Ogni chiamata vale anche sul tetto di spesa generale, che resta in vigore.
      </p>
      {preview.canStart && preview.maxCostEur !== null ? (
        <StartComparisonForm
          action={startComparison}
          entryIds={preview.entries.map((row) => row.entry.id)}
          entryLabels={preview.entries.map((row) => row.entry.label)}
          caseKeys={preview.caseKeys}
          caseLabels={preview.caseKeys.map(caseLabel)}
          calls={preview.calls}
          maxCostEur={preview.maxCostEur}
          proposedCapEur={proposedCapEur}
        />
      ) : (
        <p className="card-note">Il confronto non può partire finché restano i blocchi indicati.</p>
      )}
    </>
  );
}
