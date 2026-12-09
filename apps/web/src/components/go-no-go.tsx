// Dossier del Go/No-Go (baseline v3.2, sezioni 28 e 31): avvertenza fissa, i cinque gate in riga, la checklist di
// accettazione e le condizioni di stop voce per voce, che cosa manca. Solo aspetto: le evidenze le valuta l'API e la
// decisione la firma il proprietario nei verbali; nessun testo qui dà un verdetto. Stato sempre in parole e con un
// simbolo. Tabelle in `.ui-card-table` (a schede sul telefono); stampabile come il verbale (`.gate-document`).
import type { GoNoGoEvidenceRefResponse, GoNoGoGateResponse, GoNoGoItemResponse, GoNoGoResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { formatDateTime } from '../lib/format';
import { GATE_REASON_TEXT, gateDecisionHref, gateEvidenceText, gateHref } from '../lib/gate-labels';
import {
  GO_NO_GO_CHANGE_TEXT,
  GO_NO_GO_NOTE,
  GO_NO_GO_STATE_TEXT,
  goNoGoAddedText,
  goNoGoEvidenceStatus,
  goNoGoHashText,
  goNoGoMissingSummary,
  goNoGoOutcomeText,
} from '../lib/go-no-go-labels';
import { GateCounts, GateDecisionPill, GateReview } from './gates';
import { PrintButton } from './print-button';
import { Card, Pill } from './ui';

/** Avvertenza fissa: la pagina raccoglie, il proprietario decide. */
export function GoNoGoNote() {
  return (
    <div className="gate-note" role="note">
      {GO_NO_GO_NOTE.map((line) => (
        <p key={line} className="go-no-go-note-line">
          {line}
        </p>
      ))}
    </div>
  );
}

function EvidenceLink({ evidence }: { evidence: Pick<GoNoGoEvidenceRefResponse, 'gateKey' | 'code' | 'linkPath'> }) {
  const title = gateEvidenceText(evidence.code).title;
  return (
    <>
      <Link href={gateHref(evidence.gateKey)}>{evidence.gateKey}</Link> · {title}
      {evidence.linkPath && evidence.linkPath.startsWith('/') && (
        <>
          {' '}
          · <Link href={evidence.linkPath}>dati</Link>
        </>
      )}
    </>
  );
}

/** I cinque gate in riga: conteggi, ultimo verbale, revisione, evidenze cambiate dopo il verbale. */
export function GoNoGoGatesTable({ gates }: { gates: readonly GoNoGoGateResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table go-no-go-table">
        <caption className="sr-only">Gate G1–G5: evidenze di oggi e ultimo verbale</caption>
        <thead>
          <tr>
            <th scope="col">Gate</th>
            <th scope="col">Evidenze di oggi</th>
            <th scope="col">Ultimo verbale</th>
            <th scope="col">Revisione</th>
            <th scope="col">Dopo il verbale</th>
          </tr>
        </thead>
        <tbody>
          {gates.map((gate) => {
            const latest = gate.latestDecision;
            const change = gate.evidenceChange;
            const changeText = GO_NO_GO_CHANGE_TEXT[change.status];
            const hash = goNoGoHashText(change.hashMatches);
            return (
              <tr key={gate.gateKey} className={change.status === 'changed' || latest?.reviewOverdue ? 'go-no-go-row-alert' : undefined}>
                <td data-label="Gate">
                  <Link href={gateHref(gate.gateKey)}>
                    {gate.gateKey} · {gate.name}
                  </Link>
                </td>
                <td data-label="Evidenze di oggi">
                  <GateCounts counts={gate.counts} />
                </td>
                <td data-label="Ultimo verbale">
                  {latest ? (
                    <span className="go-no-go-decision">
                      <GateDecisionPill decision={latest.decision} />{' '}
                      <Link href={gateDecisionHref(gate.gateKey, latest.id)}>
                        Verbale {latest.version} del {formatDateTime(latest.decidedAt)}
                      </Link>
                    </span>
                  ) : (
                    'Nessun verbale'
                  )}
                </td>
                <td data-label="Revisione">{latest ? <GateReview decision={latest} /> : '—'}</td>
                <td data-label="Dopo il verbale">
                  <div className="go-no-go-cell">
                    <Pill tone={changeText.tone}>{changeText.label}</Pill>
                    {change.changes.length > 0 && (
                      <ul className="gate-plain-list go-no-go-changes">
                        {change.changes.map((item) => (
                          <li key={item.code}>
                            {gateEvidenceText(item.code).title}: {goNoGoOutcomeText(item.before)} → {goNoGoOutcomeText(item.now)}
                          </li>
                        ))}
                      </ul>
                    )}
                    {change.added.length > 0 && <p className="gate-evidence-counts">{goNoGoAddedText(change.added.map((code) => gateEvidenceText(code).title))}</p>}
                    {change.snapshotEvaluatedAt && <p className="gate-evidence-counts">Fotografia del {formatDateTime(change.snapshotEvaluatedAt)}</p>}
                    {hash && <p className="gate-evidence-counts">{hash}</p>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Voci della checklist o condizioni di stop: stato in parole, evidenze collegate come rimandi. */
export function GoNoGoItemsTable({ items, caption, firstColumn }: { items: readonly GoNoGoItemResponse[]; caption: string; firstColumn: string }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table go-no-go-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{firstColumn}</th>
            <th scope="col">Stato</th>
            <th scope="col">Evidenze collegate</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const state = GO_NO_GO_STATE_TEXT[item.state];
            return (
              <tr key={item.key} className={`go-no-go-item go-no-go-item-${item.state}`}>
                <td data-label={firstColumn} className="ui-cell-item">
                  <div className="go-no-go-cell">
                    <span className="go-no-go-item-text">{item.text}</span>
                    <span className="ui-cell-detail">{item.baselineRef}</span>
                  </div>
                </td>
                <td data-label="Stato">
                  <div className="go-no-go-cell">
                    <Pill tone={state.tone}>
                      <span aria-hidden="true">{state.symbol} </span>
                      {state.label}
                    </Pill>
                    <span className="ui-cell-detail">{state.text}</span>
                  </div>
                </td>
                <td data-label="Evidenze collegate">
                  {item.evidence.length === 0 ? (
                    'Nessuna: da descrivere nel verbale.'
                  ) : (
                    <ul className="gate-plain-list go-no-go-evidence">
                      {item.evidence.map((evidence) => {
                        const status = goNoGoEvidenceStatus(evidence);
                        return (
                          <li key={`${evidence.gateKey}-${evidence.code}`}>
                            <Pill tone={status.tone}>
                              <span aria-hidden="true">{status.symbol} </span>
                              {status.label}
                            </Pill>{' '}
                            <EvidenceLink evidence={evidence} />
                            {evidence.reason && <span className="ui-cell-detail">Perché: {GATE_REASON_TEXT[evidence.reason]}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Che cosa manca: evidenze del sistema senza il dato, attestazioni non fatte, gate senza verbale. */
export function GoNoGoMissing({ missing }: { missing: GoNoGoResponse['missing'] }) {
  return (
    <div className="go-no-go-missing">
      <p className="card-note">{goNoGoMissingSummary(missing)}</p>
      {missing.gatesWithoutDecision.length > 0 && (
        <p className="gate-evidence-text">
          Gate senza verbale:{' '}
          {missing.gatesWithoutDecision.map((gate, index) => (
            <span key={gate}>
              {index > 0 && ', '}
              <Link href={gateHref(gate)}>{gate}</Link>
            </span>
          ))}
          .
        </p>
      )}
      <h3 className="gate-facts-title">Evidenze del sistema senza il dato</h3>
      {missing.systemEvidence.length === 0 ? (
        <p className="gate-evidence-text">Nessuna.</p>
      ) : (
        <ul className="gate-plain-list">
          {missing.systemEvidence.map((item) => (
            <li key={`${item.gateKey}-${item.code}`}>
              <EvidenceLink evidence={item} /> — {goNoGoOutcomeText(item.outcome)}
              {item.reason && <>: {GATE_REASON_TEXT[item.reason]}</>}
            </li>
          ))}
        </ul>
      )}
      <h3 className="gate-facts-title">Attestazioni non ancora fatte nell’ultimo verbale</h3>
      {missing.attestations.length === 0 ? (
        <p className="gate-evidence-text">Nessuna.</p>
      ) : (
        <ul className="gate-plain-list">
          {missing.attestations.map((item) => (
            <li key={`${item.gateKey}-${item.code}`}>
              <EvidenceLink evidence={{ ...item, linkPath: null }} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Il dossier intero, stampabile come il verbale. */
export function GoNoGoDocument({ dossier }: { dossier: GoNoGoResponse }) {
  return (
    <article className="gate-document go-no-go-document" aria-label="Dossier del Go/No-Go">
      <div className="gate-print-actions">
        <PrintButton label="Stampa il dossier" />
      </div>
      <GoNoGoNote />
      <p className="card-note">Evidenze valutate il {formatDateTime(dossier.evaluatedAt)}.</p>
      <Card title="Gate G1–G5">
        <GoNoGoGatesTable gates={dossier.gates} />
      </Card>
      <Card title="Checklist di accettazione (sezione 28)">
        <GoNoGoItemsTable items={dossier.checklist} caption="Checklist di accettazione, voce per voce" firstColumn="Voce" />
      </Card>
      <Card title="Condizioni di stop iniziale (sezione 31)">
        <p className="card-note">Ognuna, se presente, impedisce l’espansione finché il controllo non è corretto o il caso d’uso ristretto.</p>
        <GoNoGoItemsTable items={dossier.stopConditions} caption="Condizioni di stop iniziale" firstColumn="Condizione" />
      </Card>
      <Card title="Che cosa manca">
        <GoNoGoMissing missing={dossier.missing} />
      </Card>
    </article>
  );
}
