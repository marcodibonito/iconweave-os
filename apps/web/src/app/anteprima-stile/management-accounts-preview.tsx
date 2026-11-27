// Anteprima del bilancio gestionale (puntata 60): competenza con le categorie e l'imponibile presunto, cassa per origine
// con un abbinamento parziale, copertura con mesi senza estratto, saldi con i motivi dove mancano, crediti e debiti,
// confronto con l'anno prima, un anno vuoto e le aliquote presunte per categoria. Dati inventati, nessuna chiamata all'API.
import { CategoryVatRateList } from '../../components/category-vat-rates';
import {
  BalancesTable,
  CashTable,
  ComparisonTable,
  CompetenceNotes,
  CompetenceTable,
  CoverageTable,
  HowToReadManagement,
  OpenPositionsTable,
} from '../../components/management-accounts';
import { Card, Notice } from '../../components/ui';
import { MANAGEMENT_NOTE } from '../../lib/management-accounts-labels';
import { previewCategoryVatRate } from './actions';
import { DEMO_MANAGEMENT, DEMO_MANAGEMENT_EMPTY, DEMO_VAT_RATES } from './management-accounts-preview-data';

export function ManagementAccountsPreview() {
  const data = DEMO_MANAGEMENT;
  return (
    <>
      <Card title={`Bilancio gestionale ${data.year}: competenza (demo)`} className="span-12" id="bilancio">
        <Notice tone="info">
          {data.disclaimer}. {MANAGEMENT_NOTE}
        </Notice>
        <CompetenceTable data={data} />
        <CompetenceNotes data={data} />
      </Card>
      <Card title="Bilancio: cassa e copertura degli estratti (demo)" className="span-12">
        <CashTable data={data} />
        <CoverageTable data={data} />
      </Card>
      <Card title="Bilancio: saldi a fine mese (demo)" className="span-12">
        <BalancesTable data={data} />
      </Card>
      <Card title="Bilancio: crediti, debiti e confronto (demo)" className="span-12">
        <OpenPositionsTable data={data} />
        <ComparisonTable data={data} />
        <HowToReadManagement data={data} />
      </Card>
      <Card title="Bilancio: anno senza conti né documenti (demo)" className="span-12">
        <CompetenceTable data={DEMO_MANAGEMENT_EMPTY} />
        <CoverageTable data={DEMO_MANAGEMENT_EMPTY} />
        <BalancesTable data={DEMO_MANAGEMENT_EMPTY} />
      </Card>
      <Card title="Aliquote presunte delle categorie (demo)" className="span-12">
        <CategoryVatRateList data={DEMO_VAT_RATES} actionFor={(id) => previewCategoryVatRate.bind(null, id)} />
      </Card>
    </>
  );
}
