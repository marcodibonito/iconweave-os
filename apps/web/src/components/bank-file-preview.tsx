// Anteprima di un estratto CSV o Excel (puntata 56): prime righe del file come testo, con le lettere delle colonne e
// i numeri delle righe, e i movimenti letti con il profilo (o il primo errore in parole). Nulla si calcola qui: righe,
// importi e totali arrivano dall'API. Le celle sono testo semplice (una formula o un markup restano lettere). La
// tabella scorre dentro il suo riquadro, la pagina no.
import { bankColumnLetter, type BankPreviewInterpretation, type BankStatementPreviewResponse } from '@iconweave/contracts';
import { skippedText, statementErrorText } from '../lib/bank-labels';
import { countLabel, formatAmount, formatDate } from '../lib/format';
import { BalanceAmount, SignedAmount } from './bank';
import { Notice } from './ui';

const CELL_MAX = 80;

const cellText = (value: string): string => (Array.from(value).length > CELL_MAX ? `${Array.from(value).slice(0, CELL_MAX).join('')}…` : value);

/** Prime righe del file: righe da 1 come nel file, colonne a lettere; la riga delle intestazioni del profilo evidenziata. */
export function BankRawRowsTable({ preview, headerRow }: { preview: BankStatementPreviewResponse; headerRow?: number | null }) {
  const columns = Math.max(preview.columnCount, ...preview.rows.map((row) => row.length), 1);
  const letters = Array.from({ length: columns }, (_, index) => bankColumnLetter(index));
  return (
    <div className="bank-preview">
      <p className="ui-form-note">
        {preview.sheet !== null && <>Foglio «{preview.sheet}». </>}
        {preview.rows.length < preview.totalRows
          ? `Prime ${preview.rows.length} righe di ${preview.totalRows}, ${countLabel(columns, 'colonna', 'colonne')}.`
          : `${countLabel(preview.totalRows, 'riga', 'righe')}, ${countLabel(columns, 'colonna', 'colonne')}.`}
        {preview.detected && (
          <>
            {' '}
            Letto con il separatore e la codifica più probabili ({preview.detected.delimiter === '\t' ? 'tabulazione' : `«${preview.detected.delimiter}»`},{' '}
            {preview.detected.encoding.toUpperCase()}): scegli nel profilo quelli giusti.
          </>
        )}
      </p>
      <div className="bank-preview-scroll" role="region" aria-label="Prime righe del file" tabIndex={0}>
        <table className="bank-preview-table">
          <thead>
            <tr>
              <th scope="col">Riga</th>
              {letters.map((letter) => (
                <th key={letter} scope="col">
                  {letter}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row, index) => (
              <tr key={index} className={headerRow === index + 1 ? 'bank-preview-header' : undefined}>
                <th scope="row">{index + 1}</th>
                {letters.map((letter, column) => (
                  <td key={letter}>{cellText(row[column] ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {headerRow != null && headerRow <= preview.rows.length && <p className="ui-form-note">In evidenza la riga {headerRow}, quella delle intestazioni nel profilo.</p>}
    </div>
  );
}

/** Movimenti letti con il profilo (i primi), con il periodo e i totali dell'API; oppure il primo errore, con riga e colonna. */
export function BankPreviewInterpretationView({ interpretation }: { interpretation: BankPreviewInterpretation }) {
  if (!interpretation.ok) {
    return (
      <Notice tone="error">
        Con questo profilo il file non si carica: {statementErrorText(interpretation.reason, interpretation.details)}
      </Notice>
    );
  }
  const activity = interpretation.movements.some((movement) => movement.providerTransactionId !== null || movement.providerType !== null);
  const withDetails = interpretation.movements.some((movement) => movement.details !== null);
  return (
    <div className="bank-preview">
      <Notice tone="success">
        Con questo profilo si leggono {countLabel(interpretation.movementCount, 'movimento', 'movimenti')}, dal {formatDate(interpretation.periodFrom)} al{' '}
        {formatDate(interpretation.periodTo)}: entrate <SignedAmount amount={interpretation.totals.incoming} />, uscite{' '}
        <SignedAmount amount={interpretation.totals.outgoing} />, saldo dei movimenti <SignedAmount amount={interpretation.totals.net} />.
      </Notice>
      {interpretation.fileBalances && (
        <p className="ui-form-note">
          Saldo progressivo del file controllato riga per riga: iniziale <BalanceAmount amount={interpretation.fileBalances.openingBalance} />, finale{' '}
          <BalanceAmount amount={interpretation.fileBalances.closingBalance} />. Al caricamento valgono questi.
        </p>
      )}
      {skippedText(interpretation.skipped) && <p className="ui-form-note">{skippedText(interpretation.skipped)}</p>}
      <div className="bank-preview-scroll" role="region" aria-label="Movimenti letti" tabIndex={0}>
        <table className="bank-preview-table">
          <caption className="sr-only">Primi movimenti letti con il profilo</caption>
          <thead>
            <tr>
              <th scope="col">Riga</th>
              <th scope="col">Data</th>
              <th scope="col">Valuta</th>
              <th scope="col" className="bank-preview-number">
                Importo
              </th>
              <th scope="col">Controparte</th>
              <th scope="col">Causale</th>
              <th scope="col">Riferimento</th>
              {withDetails && <th scope="col">Dettagli dell’operazione</th>}
              {activity && <th scope="col">Transazione</th>}
            </tr>
          </thead>
          <tbody>
            {interpretation.movements.map((movement) => (
              <tr key={`${movement.row}-${movement.entryKind}`}>
                <th scope="row">{movement.row}</th>
                <td>{formatDate(movement.bookingDate)}</td>
                <td>{movement.valueDate ? formatDate(movement.valueDate) : '—'}</td>
                <td className="bank-preview-number">
                  <SignedAmount amount={movement.amount} />
                  {movement.originalAmount !== null && movement.originalCurrency !== null && (
                    <span className="bank-note bank-original">
                      in origine {formatAmount(movement.originalAmount.replace(/^-/, ''), movement.originalCurrency)}
                    </span>
                  )}
                </td>
                <td>{cellText(movement.counterpartyName ?? '—')}</td>
                <td>{movement.entryKind === 'fee' ? 'Commissione della riga' : cellText(movement.remittance ?? '—')}</td>
                <td>{cellText(movement.reference ?? '—')}</td>
                {withDetails && (
                  <td className="bank-text" title={movement.details !== null && Array.from(movement.details).length > CELL_MAX ? movement.details : undefined}>
                    {cellText(movement.details ?? '—')}
                  </td>
                )}
                {activity && <td>{cellText([movement.providerType, movement.providerTransactionId].filter(Boolean).join(' · ') || '—')}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {interpretation.movements.length < interpretation.movementCount && (
        <p className="ui-form-note">
          Qui i primi {interpretation.movements.length}: gli altri si vedono dopo il caricamento.
        </p>
      )}
    </div>
  );
}
