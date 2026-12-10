// Riscontro dell'audit sulle affermazioni del CEO (puntata 79): la sezione della scheda del rapporto e la tabella di
// `/rapporti/riscontri`. Frammenti del modello solo come testo semplice (React li scrive come testo), mai HTML né link.
import type { CeoClaimReviewListItem, CeoClaimReviewResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { VERDICT_LABEL } from '../lib/agent-cost-labels';
import { reportTask } from '../lib/agent-report-labels';
import {
  AUDIT_OUTCOME_LABEL,
  auditItemText,
  CLAIM_CLOSING_NOTE,
  CLAIM_DISCREPANCY_TEXT,
  CLAIM_INTEGRITY_TEXT,
  CLAIM_LIMITS_NOTE,
  CLAIM_REVIEWS_HREF,
  CLAIM_UNVERIFIABLE_TEXT,
  claimCodesText,
  claimNumberText,
  claimOutcomeLabel,
  claimPathText,
  claimReviewHref,
} from '../lib/ceo-claims-labels';
import { formatDateTime } from '../lib/format';
import { DataTable, Notice, Pill } from './ui';

export function ClaimOutcomePill({ outcome, state }: Pick<CeoClaimReviewListItem, 'outcome' | 'state'>) {
  const label = claimOutcomeLabel(outcome, state);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Contenuto della sezione «Riscontro dell'audit»; `null` = lettura non riuscita, che non fa cadere la scheda. */
export function ClaimReviewView({ review }: { review: CeoClaimReviewResponse | null }) {
  if (review === null) return <Notice tone="error">Non riesco a leggere ora il riscontro dell’audit: riprova più tardi. Il resto della scheda è completo.</Notice>;
  const integrity = CLAIM_INTEGRITY_TEXT[review.integrity];
  return (
    <div className="report-text claim-review">
      <p className="report-level">
        <ClaimOutcomePill outcome={review.outcome} state={review.state} />
        <Pill tone={integrity.tone}>{integrity.label}</Pill>
      </p>
      <p className="card-note">{CLAIM_LIMITS_NOTE}</p>
      <p className="card-note">{integrity.text}</p>
      {review.unverifiableReason !== null && <Notice tone="info">Non verificabile: {CLAIM_UNVERIFIABLE_TEXT[review.unverifiableReason]}</Notice>}
      {review.discrepancies.length > 0 && (
        <>
          <h3 className="report-subtitle">Discordanze</h3>
          <ul className="report-findings">
            {review.discrepancies.map((item) => {
              const text = CLAIM_DISCREPANCY_TEXT[item.code];
              const details = item.code === 'AUDIT_MISMATCH' ? item.details.map((path) => claimPathText(review.taskKey, path)) : item.details;
              const others = item.count - item.details.length;
              return (
                <li key={item.code} className="report-finding">
                  <span className="report-finding-head">
                    <Pill tone="danger">{text.title}</Pill>
                  </span>
                  <span className="report-plain">
                    {text.text} {details.join(', ')}
                    {details.length > 0 && others > 0 && ` e altri ${others}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {review.state !== 'none' && <p className="card-note">{CLAIM_CLOSING_NOTE}</p>}
      {review.unverifiableReason === null && (
        <>
          <h3 className="report-subtitle">Numeri citati</h3>
          {review.numbers.length === 0 ? (
            <p className="card-note">Il testo non cita numeri scritti in cifre.</p>
          ) : (
            <DataTable
              rows={review.numbers}
              rowKey={(row) => row.token}
              caption="Numeri citati nel testo e punto dei dati in cui si trovano"
              wrapClassName="ui-card-table calls-table claims-table"
              rowClassName={(row) => (row.source === 'not_found' ? 'calls-row-unattributed' : undefined)}
              columns={[
                { header: 'Numero', primary: true, cell: (row) => (row.occurrences > 1 ? `${row.token} (${row.occurrences} volte)` : row.token) },
                {
                  header: 'Riscontro',
                  cell: (row) => {
                    const label = claimNumberText(review.taskKey, row);
                    return <Pill tone={label.tone}>{label.label}</Pill>;
                  },
                },
                { header: 'Dove', cell: (row) => <span className="report-plain">{claimNumberText(review.taskKey, row).text}</span> },
              ]}
            />
          )}
        </>
      )}
      {review.audit.length > 0 && (
        <>
          <h3 className="report-subtitle">Confronto con l’audit</h3>
          <p className="card-note">
            I consensi della giornata, ricontati dagli eventi dell’audit dall’inizio del giorno a Roma fino all’istante dei dati.
          </p>
          <DataTable
            rows={review.audit}
            rowKey={(row) => row.key}
            caption="Conteggi del rapporto della sera confrontati con l’audit"
            wrapClassName="ui-card-table calls-table claims-table"
            rowClassName={(row) => (row.outcome === 'different' ? 'calls-row-unattributed' : undefined)}
            columns={[
              { header: 'Voce', primary: true, cell: (row) => claimPathText(review.taskKey, row.key) },
              { header: 'Esito', cell: (row) => <Pill tone={AUDIT_OUTCOME_LABEL[row.outcome].tone}>{AUDIT_OUTCOME_LABEL[row.outcome].label}</Pill> },
              { header: 'Perché', cell: (row) => <span className="report-plain">{auditItemText(row, review.auditBoundarySeconds)}</span> },
            ]}
          />
        </>
      )}
      <p className="card-note">
        <Link href={CLAIM_REVIEWS_HREF} className="ui-row-link">
          Tutti i riscontri del CEO
        </Link>
      </p>
    </div>
  );
}

/** Elenco dei riscontri: codici e conteggi, mai il testo del modello. */
export function ClaimReviewsTable({ items }: { items: readonly CeoClaimReviewListItem[] }) {
  return (
    <DataTable
      rows={items}
      rowKey={(row) => row.reportId}
      caption="Rapporti del CEO col riscontro dell’audit, discordanze aperte in cima"
      wrapClassName="ui-card-table calls-table claims-table"
      rowClassName={(row) => (row.state === 'open' ? 'calls-row-unattributed' : undefined)}
      columns={[
        {
          header: 'Completato',
          primary: true,
          cell: (row) => (
            <Link href={claimReviewHref(row.reportId)} className="ui-row-link">
              {formatDateTime(row.finishedAt)}
            </Link>
          ),
        },
        { header: 'Rapporto', cell: (row) => reportTask(row.taskKey).title },
        { header: 'Esito', cell: (row) => <ClaimOutcomePill outcome={row.outcome} state={row.state} /> },
        { header: 'Che cosa', cell: (row) => <span className="report-plain">{claimCodesText(row)}</span> },
        {
          header: 'Giudizio',
          cell: (row) =>
            row.latestVerdict === null ? <Pill tone="neutral">Non giudicato</Pill> : <Pill tone={VERDICT_LABEL[row.latestVerdict].tone}>{VERDICT_LABEL[row.latestVerdict].label}</Pill>,
        },
      ]}
    />
  );
}
