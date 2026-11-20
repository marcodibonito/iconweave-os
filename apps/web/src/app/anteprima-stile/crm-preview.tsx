// Componenti di anagrafiche e CRM con dati dimostrativi (anteprima dello stile, solo in sviluppo).
import {
  ActionForm,
  CheckboxField,
  DialogButton,
  DialogCancel,
  FieldGroup,
  FormActions,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from '../../components/form';
import {
  Card,
  type Column,
  DataList,
  DataTable,
  FilterLinks,
  Notice,
  PageHeader,
  Pagination,
  Pill,
  SearchBar,
} from '../../components/ui';
import type { ServiceCatalogItemResponse } from '@iconweave/contracts';
import { ProposalItemsEditor } from '../../components/proposal-items-editor';
import { formatAmount } from '../../lib/format';
import { activeLabel, CATALOG_NOTE, isLocked, kindLabel, kindMissingNote, lockedNote, unitLabel } from '../../lib/service-catalog-labels';
import { listPagination, readListParams } from '../../lib/list-params';
import { previewSubmit } from './actions';
import { vatLabel, vatMissingNote } from '../../lib/vat-labels';
import { DEMO_CATALOG, DEMO_CATALOG_EXEMPT, DEMO_CATALOG_HOSTING_ID, DEMO_CATALOG_KIND_MISSING, DEMO_CATALOG_WEB_ID } from './reports-preview-data';

/**
 * Listino della demo con la voce esente (aliquota 0, natura N4) e quella ancora «da indicare» per tipo e IVA (nata prima
 * delle migrazioni 0032 e 0035).
 */
const CATALOG_WITH_MISSING: readonly ServiceCatalogItemResponse[] = [...DEMO_CATALOG, DEMO_CATALOG_EXEMPT, DEMO_CATALOG_KIND_MISSING];

interface DemoRow {
  id: string;
  name: string;
  city: string;
  value: string;
  status: { label: string; tone: 'success' | 'medium' | 'neutral' };
}

const ROWS: readonly DemoRow[] = [
  { id: '1', name: 'Rossi Impianti Srl (demo)', city: 'Pozzuoli (NA)', value: '12400.00', status: { label: 'Attivo', tone: 'success' } },
  { id: '2', name: 'Studio Bianchi (demo)', city: 'Napoli (NA)', value: '3800.50', status: { label: 'Potenziale', tone: 'medium' } },
  { id: '3', name: 'Verdi Srl (demo)', city: 'Caserta (CE)', value: '950.00', status: { label: 'Disattivato', tone: 'neutral' } },
];

const catalogColumns: ReadonlyArray<Column<ServiceCatalogItemResponse>> = [
  { header: 'Codice', primary: true, cell: (item) => <span className="ui-row-link">{item.code}</span> },
  { header: 'Descrizione', cell: (item) => item.description },
  { header: 'Tipo', cell: (item) => <Pill tone={kindLabel(item.kind).tone}>{kindLabel(item.kind).label}</Pill> },
  { header: 'IVA', cell: (item) => <Pill tone={vatLabel(item.vatRate, item.vatNature).tone}>{vatLabel(item.vatRate, item.vatNature).label}</Pill> },
  { header: 'Unità', cell: (item) => unitLabel(item.unit) },
  { header: 'Importo', numeric: true, cell: (item) => formatAmount(item.unitAmount, item.currency) },
  {
    header: 'Stato',
    cell: (item) => (
      <>
        <Pill tone={activeLabel(item.active).tone}>{activeLabel(item.active).label}</Pill>
        {isLocked(item) && <span className="ui-item-detail"> · usata in offerta</span>}
      </>
    ),
  },
];

const columns: ReadonlyArray<Column<DemoRow>> = [
  { header: 'Cliente', primary: true, cell: (row) => <span className="ui-row-link">{row.name}</span> },
  { header: 'Città', cell: (row) => row.city },
  { header: 'Valore', numeric: true, cell: (row) => formatAmount(row.value) },
  { header: 'Stato', cell: (row) => <Pill tone={row.status.tone}>{row.status.label}</Pill> },
];

export function CrmPreview() {
  return (
    <>
      <Card title="Intestazione di pagina, avvisi" className="span-12">
        <div className="sampler">
          <PageHeader
            eyebrow="Anagrafiche · demo"
            title="Rossi Impianti Srl"
            back={{ href: '/anteprima-stile', label: 'Clienti' }}
            meta={
              <>
                <Pill tone="success">Attivo</Pill>
                <span>P. IVA 12345678903 (demo)</span>
              </>
            }
          />
          <Notice>Esempio di conferma: modifiche salvate.</Notice>
          <Notice tone="error">Esempio di errore nella pagina.</Notice>
        </div>
      </Card>

      <Card title="Elenco con ricerca, filtri e pagine" className="span-7">
        <div className="ui-toolbar">
          <SearchBar action="/anteprima-stile" label="Ricerca dimostrativa" placeholder="Nome, partita IVA o email" value="" />
          <FilterLinks
            label="Filtro dimostrativo"
            items={[
              { label: 'Tutti', href: '/anteprima-stile', active: true },
              { label: 'Potenziali', href: '/anteprima-stile?stato=prospect', active: false },
              { label: 'Attivi', href: '/anteprima-stile?stato=active', active: false },
            ]}
          />
        </div>
        <DataTable caption="Clienti dimostrativi" rows={ROWS} columns={columns} rowKey={(row) => row.id} />
        <Pagination {...listPagination('/anteprima-stile', readListParams({ perPagina: '25' }), 57, 3)} />
      </Card>

      <Card title="Dati di una scheda e versioni" className="span-5">
        <DataList
          items={[
            { label: 'Codice SDI', value: 'M5UXCR1 (demo)' },
            { label: 'Email', value: 'info@esempio.it' },
            { label: 'Telefono', value: null },
          ]}
        />
        <ol className="ui-versions" aria-label="Versioni dimostrative">
          <li className="ui-version ui-version-latest">
            <div className="ui-version-head">
              <span className="ui-version-number">v2</span>
              <span className="ui-version-amount">{formatAmount('4200.00')}</span>
              <Pill tone="medium">Inviata</Pill>
            </div>
            <p className="ui-item-detail">valida fino al 30 nov 2026 · demo</p>
          </li>
          <li className="ui-version">
            <div className="ui-version-head">
              <span className="ui-version-number">v1</span>
              <span className="ui-version-amount">{formatAmount('4800.00')}</span>
              <Pill tone="neutral">Scaduta</Pill>
            </div>
          </li>
        </ol>
      </Card>

      <Card title="Modulo con errori e finestre di dialogo" className="span-12">
        <ActionForm
          action={previewSubmit}
          label="Modulo dimostrativo"
          initialState={{
            status: 'error',
            formError: 'Esempio di errore generale in cima al modulo.',
            fieldErrors: { name: 'Campo obbligatorio' },
          }}
        >
          <FieldGroup legend="Anagrafica (demo)">
            <TextField name="name" label="Ragione sociale" required wide />
            <SelectField
              name="kind"
              label="Tipo"
              required
              options={[
                { value: 'company', label: 'Azienda' },
                { value: 'person', label: 'Persona fisica' },
              ]}
            />
            <TextField name="vatNumber" label="Partita IVA" hint="11 cifre; per l'estero il prefisso del paese." />
            <TextAreaField name="note" label="Note" rows={2} />
            <CheckboxField name="isPrimary" label="Referente principale" />
          </FieldGroup>
          <FormActions>
            <SubmitButton>Invia (risponde con un errore dimostrativo)</SubmitButton>
            <DialogButton label="Apri una conferma" variant="ghost" size="md" title="Conferma dimostrativa" description="Le azioni che non si annullano chiedono conferma in una finestra come questa.">
              <FormActions>
                <DialogCancel>Chiudi</DialogCancel>
              </FormActions>
            </DialogButton>
          </FormActions>
        </ActionForm>
      </Card>

      <Card title="Listino dei servizi (demo)" className="span-12">
        <p className="card-note">{CATALOG_NOTE}</p>
        <Notice tone="info">{kindMissingNote(1)}</Notice>
        <Notice tone="info">{vatMissingNote(1)}</Notice>
        <DataTable caption="Voci del listino (demo)" rows={CATALOG_WITH_MISSING} columns={catalogColumns} rowKey={(item) => item.id} />
        {DEMO_CATALOG[0] && <Notice>{lockedNote(DEMO_CATALOG[0])}</Notice>}
      </Card>

      <Card title="Nuova versione dell’offerta: righe (demo)" className="span-12">
        <ActionForm action={previewSubmit} label="Righe dell'offerta (demo)">
          <ProposalItemsEditor
            catalog={CATALOG_WITH_MISSING}
            currency="EUR"
            initialRows={[
              { catalogItemId: DEMO_CATALOG_WEB_ID, quantity: '1' },
              { catalogItemId: DEMO_CATALOG_HOSTING_ID, quantity: '12' },
              { catalogItemId: DEMO_CATALOG_EXEMPT.id, quantity: '2' },
              { catalogItemId: DEMO_CATALOG_KIND_MISSING.id, quantity: '1' },
            ]}
          />
          <FormActions>
            <SubmitButton>Invia (risponde con un errore dimostrativo)</SubmitButton>
          </FormActions>
        </ActionForm>
      </Card>
    </>
  );
}
