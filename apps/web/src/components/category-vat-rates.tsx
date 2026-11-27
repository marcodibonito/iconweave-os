// Elenco delle categorie delle spese con l'aliquota presunta (puntata 60): una scheda comprimibile per categoria, con
// l'aliquota in uso, da dove viene e il modulo del cambio. Le categorie le legge Fatture in Cloud; l'aliquota la sceglie
// il proprietario. Le commissioni PayPal valgono 0% per natura e non hanno una scelta qui.
import type { CategoryVatRatesResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { formatDateTime } from '../lib/format';
import { rateLabel, RATE_SOURCE_LABEL } from '../lib/management-accounts-labels';
import { CategoryVatRateForm } from './category-vat-rate-form';
import { CollapsibleCard } from './collapsible-card';
import type { ServerFormAction } from './form';
import { EmptyState, Pill } from './ui';

export function CategoryVatRateList({ data, actionFor }: { data: CategoryVatRatesResponse; actionFor: (categoryId: string) => ServerFormAction }) {
  return (
    <>
      <p className="card-note">
        Le spese di banca, quelle a mano e le commissioni non hanno l’IVA separata: il <Link href="/bilancio">bilancio gestionale</Link> ne scorpora un
        imponibile presunto con l’aliquota della categoria. Senza una scelta vale il {rateLabel(data.defaultRate)}, detto «presunto». Le commissioni PayPal
        valgono {rateLabel(data.feeRate)} per natura. Le fatture ricevute hanno imponibile e IVA veri e non usano questa aliquota.
      </p>
      {data.items.length === 0 ? (
        <EmptyState title="Nessuna categoria">Le categorie arrivano da Fatture in Cloud con l’importazione.</EmptyState>
      ) : (
        <div className="mgmt-rate-list">
          {data.items.map((category) => (
            <CollapsibleCard
              key={category.categoryId}
              title={category.name}
              status={
                <>
                  <Pill tone={category.source === 'owner' ? 'success' : 'neutral'}>{rateLabel(category.vatRate)}</Pill> {RATE_SOURCE_LABEL[category.source]}
                  {category.missingSince !== null && <> · non più in Fatture in Cloud</>}
                </>
              }
            >
              <span id={`categoria-${category.categoryId}`} />
              {category.current && (
                <p className="card-note">
                  Versione {category.current.version} del {formatDateTime(category.current.createdAt)}
                  {category.current.reason ? ` · motivo: ${category.current.reason}` : ''}
                </p>
              )}
              <CategoryVatRateForm category={category} action={actionFor(category.categoryId)} />
            </CollapsibleCard>
          ))}
        </div>
      )}
    </>
  );
}
