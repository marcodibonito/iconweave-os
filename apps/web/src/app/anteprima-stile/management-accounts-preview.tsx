// Anteprima del bilancio gestionale (puntata 60), con le stesse schede comprimibili della pagina: competenza con le
// categorie e l'imponibile presunto, cassa per origine con un abbinamento parziale, copertura con mesi senza estratto,
// saldi con i motivi dove mancano, crediti e debiti, confronto con l'anno prima, un anno vuoto e le aliquote presunte per
// categoria. Dati inventati, nessuna chiamata all'API.
import { CategoryVatRateList } from '../../components/category-vat-rates';
import { ManagementSections } from '../../components/management-accounts';
import { Card, Notice } from '../../components/ui';
import { MANAGEMENT_NOTE } from '../../lib/management-accounts-labels';
import { previewCategoryVatRate } from './actions';
import { DEMO_MANAGEMENT, DEMO_MANAGEMENT_EMPTY, DEMO_VAT_RATES } from './management-accounts-preview-data';

export function ManagementAccountsPreview() {
  const data = DEMO_MANAGEMENT;
  return (
    <>
      <Card title={`Bilancio gestionale ${data.year} (demo): sezioni comprimibili, chiuse all’apertura`} className="span-12" id="bilancio">
        <Notice tone="info">
          {data.disclaimer}. {MANAGEMENT_NOTE}
        </Notice>
      </Card>
      <ManagementSections data={data} idPrefix="bilancio-demo-" className="span-12" />
      <Card title="Bilancio: anno senza conti né documenti (demo)" className="span-12">
        <p className="card-note">Lo stesso bilancio di un anno vuoto: le schede dicono «Nessun conto» e i numeri sono a zero, mai inventati.</p>
      </Card>
      <ManagementSections data={DEMO_MANAGEMENT_EMPTY} idPrefix="bilancio-vuoto-" className="span-12" />
      <Card title="Aliquote presunte delle categorie (demo)" className="span-12">
        <CategoryVatRateList data={DEMO_VAT_RATES} actionFor={(id) => previewCategoryVatRate.bind(null, id)} />
      </Card>
    </>
  );
}
