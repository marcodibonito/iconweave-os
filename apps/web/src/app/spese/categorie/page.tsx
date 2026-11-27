import type { CategoryVatRatesResponse } from '@iconweave/contracts';
import { CategoryVatRateList } from '../../../components/category-vat-rates';
import { Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import type { SearchParams } from '../../../lib/list-params';
import { vatRateOutcome } from '../../../lib/management-accounts-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { saveCategoryVatRate } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Categorie delle spese · Iconweave OS' };

const BASE = '/spese/categorie';

// Aliquote presunte per categoria delle spese (puntata 60): servono al bilancio gestionale per scorporare l'imponibile
// delle spese senza fattura (banca e a mano). Una versione nuova per ogni cambio, con il motivo facoltativo; vale l'ultima.
export default async function ExpenseCategoriesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const result = await apiGet<CategoryVatRatesResponse>('/expenses/categories/vat-rates');
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = vatRateOutcome(typeof raw.esito === 'string' ? raw.esito : undefined);
  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Amministrazione · Spese"
          title="Categorie delle spese"
          back={{ href: '/spese', label: 'Spese' }}
          meta={<span>Aliquota presunta per scorporare l’imponibile delle spese senza fattura nel bilancio gestionale.</span>}
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Card title="Aliquote presunte">
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : (
          <CategoryVatRateList data={result.data} actionFor={(id) => saveCategoryVatRate.bind(null, id)} />
        )}
      </Card>
    </WorkPage>
  );
}
