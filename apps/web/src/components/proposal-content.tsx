// Contenuto di una versione dell'offerta nella scheda della trattativa: oggetto e testo come testo semplice (mai HTML:
// possono venire da una bozza del CMO riletta dal proprietario) e le righe con quantità, importo unitario e importo di
// riga come li ha salvati l'API, mai ricalcolati qui. Le versioni nate prima della migrazione 0029 non hanno contenuto.
import type { ProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { formatAmount } from '../lib/format';
import { proposalItemKindLabel, quantityText, serviceItemHref } from '../lib/service-catalog-labels';
import { Pill } from './ui';

export function ProposalContent({ proposal }: { proposal: Pick<ProposalResponse, 'version' | 'subject' | 'body' | 'items' | 'amount' | 'currency'> }) {
  if (proposal.subject === null && proposal.body === null && proposal.items.length === 0) return null;
  return (
    <details className="approval-raw">
      <summary>{proposal.subject ?? `Contenuto della versione ${proposal.version}`}</summary>
      {proposal.body !== null && <p className="proposal-text">{proposal.body}</p>}
      {proposal.items.length > 0 && (
        <div className="ui-table-wrap">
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
                <th scope="col" className="ui-num">
                  Importo di riga
                </th>
              </tr>
            </thead>
            <tbody>
              {proposal.items.map((item) => (
                <tr key={item.id}>
                  <td className="ui-break">
                    {item.code !== null &&
                      (item.catalogItemId !== null ? (
                        <Link href={serviceItemHref(item.catalogItemId)}>{item.code}</Link>
                      ) : (
                        <span>{item.code}</span>
                      ))}
                    {item.code !== null && ' · '}
                    {item.description}
                  </td>
                  <td>
                    <ItemKind item={item} />
                  </td>
                  <td>{quantityText(item.quantity, item.unit)}</td>
                  <td className="ui-num">{formatAmount(item.unitAmount, proposal.currency)}</td>
                  <td className="ui-num">{formatAmount(item.lineAmount, proposal.currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="ui-table-total">
                <th scope="row" colSpan={4}>
                  Totale
                </th>
                <td className="ui-num">{formatAmount(proposal.amount, proposal.currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </details>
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
