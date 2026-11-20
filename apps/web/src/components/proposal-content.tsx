// Contenuto di una versione dell'offerta nella scheda della trattativa: oggetto e testo come testo semplice (mai HTML:
// possono venire da una bozza del CMO riletta dal proprietario) e le righe con quantità, importo unitario, sconto, IVA e
// imponibile di riga come li ha salvati l'API, mai ricalcolati qui; sotto imponibile, IVA per aliquota e totale dalla
// risposta dell'API (`vatSummary`, `vatAmount`, `grossAmount`). Le versioni nate prima della migrazione 0029 non hanno
// contenuto; quelle nate prima della 0035 non hanno l'IVA («IVA non indicata (versione precedente)»).
import type { ProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { formatAmount } from '../lib/format';
import { proposalItemKindLabel, quantityText, serviceItemHref } from '../lib/service-catalog-labels';
import { VAT_LEGACY_NOTE, vatLabel } from '../lib/vat-labels';
import { Pill } from './ui';

type ContentProposal = Pick<ProposalResponse, 'version' | 'subject' | 'body' | 'items' | 'amount' | 'currency' | 'vatAmount' | 'grossAmount' | 'vatSummary'>;

/** Sconto in parole: «10%», «12,5%»; zero ⇒ null. */
export function discountText(percent: string): string | null {
  const [whole = '0', fraction = ''] = percent.trim().split('.');
  const decimals = fraction.replace(/0+$/u, '');
  const integer = whole.replace(/^0+(?=\d)/u, '');
  if (integer === '0' && decimals === '') return null;
  return `${integer}${decimals === '' ? '' : `,${decimals}`}%`;
}

export function ProposalContent({ proposal }: { proposal: ContentProposal }) {
  if (proposal.subject === null && proposal.body === null && proposal.items.length === 0) return null;
  const withDiscount = proposal.items.some((item) => discountText(item.discountPercent) !== null);
  return (
    <details className="approval-raw">
      <summary>{proposal.subject ?? `Contenuto della versione ${proposal.version}`}</summary>
      {proposal.body !== null && <p className="proposal-text">{proposal.body}</p>}
      {proposal.items.length > 0 && (
        <>
          <div className="ui-table-wrap ui-card-table">
            <table className="ui-table">
              <caption className="sr-only">{`Righe della versione ${proposal.version}`}</caption>
              <thead>
                <tr>
                  <th scope="col">Voce</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Quantità</th>
                  <th scope="col" className="ui-num">
                    Importo unitario
                  </th>
                  {withDiscount && (
                    <th scope="col" className="ui-num">
                      Sconto
                    </th>
                  )}
                  <th scope="col">IVA</th>
                  <th scope="col" className="ui-num">
                    Imponibile di riga
                  </th>
                </tr>
              </thead>
              <tbody>
                {proposal.items.map((item) => (
                  <tr key={item.id}>
                    <td className="ui-cell-item" data-label="Voce">
                      <span>
                        {item.code !== null &&
                          (item.catalogItemId !== null ? (
                            <Link href={serviceItemHref(item.catalogItemId)}>{item.code}</Link>
                          ) : (
                            <span>{item.code}</span>
                          ))}
                        {item.code !== null && ' · '}
                        {item.description}
                      </span>
                    </td>
                    <td data-label="Tipo">
                      <ItemKind item={item} />
                    </td>
                    <td data-label="Quantità">{quantityText(item.quantity, item.unit)}</td>
                    <td className="ui-num" data-label="Importo unitario">
                      {formatAmount(item.unitAmount, proposal.currency)}
                    </td>
                    {withDiscount && (
                      <td className="ui-num" data-label="Sconto">
                        {discountText(item.discountPercent) ?? '—'}
                      </td>
                    )}
                    <td data-label="IVA">
                      <Pill tone={vatLabel(item.vatRate, item.vatNature).tone}>
                        {item.vatRate === null ? 'Non indicata' : vatLabel(item.vatRate, item.vatNature).label}
                      </Pill>
                    </td>
                    <td className="ui-num" data-label="Imponibile di riga">
                      <span>
                        {formatAmount(item.lineNetAmount, proposal.currency)}
                        {item.lineNetAmount !== item.lineAmount && (
                          <span className="ui-item-detail ui-cell-detail">prima dello sconto {formatAmount(item.lineAmount, proposal.currency)}</span>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ProposalTotals proposal={proposal} />
        </>
      )}
    </details>
  );
}

/** Imponibile, IVA per aliquota e totale come li dà l'API; senza IVA (versione precedente) lo dice. */
export function ProposalTotals({ proposal }: { proposal: Pick<ProposalResponse, 'amount' | 'currency' | 'vatAmount' | 'grossAmount' | 'vatSummary'> }) {
  return (
    <dl className="proposal-items-summary" aria-label="Totali della versione">
      <dt>Imponibile</dt>
      <dd>{formatAmount(proposal.amount, proposal.currency)}</dd>
      {proposal.vatAmount === null || proposal.grossAmount === null ? (
        <>
          <dt>IVA</dt>
          <dd>{VAT_LEGACY_NOTE}</dd>
        </>
      ) : (
        <>
          {proposal.vatSummary.map((entry) => (
            <VatEntry key={`${entry.vatRate}-${entry.vatNature ?? ''}`} entry={entry} currency={proposal.currency} />
          ))}
          {proposal.vatSummary.length > 1 && (
            <>
              <dt>IVA in tutto</dt>
              <dd>{formatAmount(proposal.vatAmount, proposal.currency)}</dd>
            </>
          )}
          <dt>Totale</dt>
          <dd>
            <strong>{formatAmount(proposal.grossAmount, proposal.currency)}</strong>
          </dd>
        </>
      )}
    </dl>
  );
}

function VatEntry({ entry, currency }: { entry: ProposalResponse['vatSummary'][number]; currency: string }) {
  return (
    <>
      <dt>
        {entry.vatRate === '0' ? `Operazione senza IVA, natura ${entry.vatNature ?? '?'}` : `IVA ${entry.vatRate}%`} su{' '}
        {formatAmount(entry.taxableAmount, currency)}
      </dt>
      <dd>{formatAmount(entry.vatAmount, currency)}</dd>
    </>
  );
}

function ItemKind({ item }: { item: { kind: string | null; kindSource: string | null } }) {
  const label = proposalItemKindLabel(item);
  return (
    <>
      <Pill tone={label.tone}>{label.label}</Pill>
      {label.note !== null && <span className="ui-item-detail"> {label.note}</span>}
    </>
  );
}
