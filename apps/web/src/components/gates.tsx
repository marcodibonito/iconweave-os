// Componenti dei gate G1–G5 e dei verbali: riquadro di un gate, elenco delle evidenze (esito sempre in parole e con un
// simbolo, mai solo col colore), dati del verbale, fotografia delle evidenze, storia dei verbali. Solo aspetto: le
// evidenze le valuta l'API e il verbale lo firma il proprietario; nessun testo qui dice «gate superato». Tutto il
// testo è testo semplice. Lo stile sta in globals.css (classi "gate-"). Compaiono anche in /anteprima-stile.
import type {
  GateDecisionDetailResponse,
  GateDecisionResponse,
  GateDecisionSummaryResponse,
  GateEvidenceCountsResponse,
  GateEvidenceResponse,
  GateEvidenceSnapshotResponse,
  GateKeyValue,
  GateSummaryResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatDate, formatDateTime, formatOptionalAmount } from '../lib/format';
import {
  GATE_DECISION_TEXT,
  GATE_DOCUMENT_NOTE,
  GATE_REASON_TEXT,
  gateCountsText,
  gateDecisionHref,
  gateEvidenceStatus,
  gateEvidenceText,
  gateHref,
} from '../lib/gate-labels';
import { HashView } from './approvals';
import { PrintButton } from './print-button';
import { buttonClass, Card, DataList, Pill } from './ui';

/** Avviso fisso: il verbale non concede nulla, ma può fermare una delega. */
export function GateDocumentNote() {
  return (
    <p className="gate-note" role="note">
      <strong>{GATE_DOCUMENT_NOTE}</strong> Il sistema mostra le evidenze e non giudica il gate: la decisione la firmi tu.
    </p>
  );
}

export function GateDecisionPill({ decision }: { decision: GateDecisionResponse['decision'] }) {
  const text = GATE_DECISION_TEXT[decision];
  return <Pill tone={text.tone}>{text.label}</Pill>;
}

/** Revisione: data e, se passata, «da rivedere» scritto in parole. */
export function GateReview({ decision }: { decision: Pick<GateDecisionSummaryResponse, 'reviewOn' | 'reviewOverdue'> }) {
  return decision.reviewOverdue ? (
    <span className="gate-overdue">
      <Pill tone="danger">Revisione scaduta</Pill> dal {formatDate(decision.reviewOn)}
    </span>
  ) : (
    <span>{formatDate(decision.reviewOn)}</span>
  );
}

/** «2 con il dato · 1 senza · 0 non valutabili · 7 da attestare». */
export function GateCounts({ counts }: { counts: GateEvidenceCountsResponse }) {
  return (
    <ul className="gate-counts" aria-label="Evidenze per esito">
      <li>
        <span aria-hidden="true">✓</span> {counts.met} con il dato
      </li>
      <li>
        <span aria-hidden="true">✗</span> {counts.notMet} senza il dato
      </li>
      <li>
        <span aria-hidden="true">?</span> {counts.notAssessable} non valutabili
      </li>
      <li>
        <span aria-hidden="true">✎</span> {counts.toAttest} da attestare
      </li>
    </ul>
  );
}

/** Riquadro di un gate nella pagina dei gate: evidenza minima, conteggi, ultimo verbale e revisione. */
export function GateSummaryCard({ gate }: { gate: GateSummaryResponse }) {
  const latest = gate.latestDecision;
  return (
    <section className={latest?.reviewOverdue ? 'ui-card gate-card gate-card-overdue' : 'ui-card gate-card'} aria-labelledby={`gate-${gate.gateKey}`}>
      <header className="ui-card-head">
        <h2 className="ui-card-title" id={`gate-${gate.gateKey}`}>
          {gate.gateKey} · {gate.name}
        </h2>
        {latest ? <GateDecisionPill decision={latest.decision} /> : <Pill tone="neutral">Nessun verbale</Pill>}
      </header>
      <p className="gate-min">
        <strong>Evidenza minima (sezione 28).</strong> {gate.minimumEvidence}
      </p>
      <GateCounts counts={gate.counts} />
      {latest ? (
        <DataList
          items={[
            { label: 'Ultimo verbale', value: <Link href={gateDecisionHref(gate.gateKey, latest.id)}>Verbale {latest.version} del {formatDateTime(latest.decidedAt)}</Link> },
            { label: 'Versione rilasciata', value: <span className="report-plain">{latest.releasedVersion}</span> },
            { label: 'Revisione', value: <GateReview decision={latest} /> },
          ]}
        />
      ) : (
        <p className="card-note">Nessun verbale firmato: la decisione su questo gate non è ancora stata presa.</p>
      )}
      <Link href={gateHref(gate.gateKey)} className={buttonClass('secondary', 'sm')}>
        Apri {gate.gateKey}
      </Link>
    </section>
  );
}

/** Elenco delle evidenze: esito in parole con il simbolo, motivo, conteggi, riferimento della baseline e rimando. */
export function GateEvidenceList({ evidence, links = true }: { evidence: readonly GateEvidenceResponse[]; links?: boolean }) {
  return (
    <ul className="gate-evidence">
      {evidence.map((item) => {
        const status = gateEvidenceStatus(item);
        const text = gateEvidenceText(item.code);
        const counts = gateCountsText(item.counts);
        return (
          <li key={item.code} className={`gate-evidence-item gate-evidence-${item.outcome ?? 'owner'}`}>
            <div className="gate-evidence-head">
              <Pill tone={status.tone}>
                <span aria-hidden="true">{status.symbol} </span>
                {status.label}
              </Pill>
              <span className="gate-evidence-title">{text.title}</span>
              <span className="gate-evidence-kind">{item.kind === 'owner' ? 'la attesti tu' : 'la misura il sistema'}</span>
            </div>
            <p className="gate-evidence-text">{text.text}</p>
            {item.reason && <p className="gate-evidence-reason">Perché: {GATE_REASON_TEXT[item.reason]}</p>}
            {counts && <p className="gate-evidence-counts">Conteggi: {counts}</p>}
            <p className="gate-evidence-ref">
              {item.baselineRef} · codice <code className="gov-code">{item.code}</code>
              {links && item.linkPath && item.linkPath.startsWith('/') && (
                <>
                  {' '}
                  · <Link href={item.linkPath}>Guarda i dati</Link>
                </>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

const optional = (value: string | null): ReactNode => (value === null ? 'Non indicato' : <span className="report-plain">{value}</span>);

/** Dati del verbale come li ha firmati il proprietario, campo per campo. */
export function GateDecisionData({ decision }: { decision: GateDecisionResponse }) {
  return (
    <DataList
      items={[
        { label: 'Gate', value: decision.gateKey },
        { label: 'Verbale', value: String(decision.version) },
        { label: 'Decisione', value: GATE_DECISION_TEXT[decision.decision].text },
        { label: 'Versione rilasciata', value: <span className="report-plain">{decision.releasedVersion}</span> },
        { label: 'Firmato da', value: <span className="report-plain">{decision.ownerName}</span> },
        { label: 'Firmato il', value: formatDateTime(decision.decidedAt) },
        { label: 'Motivo', value: <span className="report-plain">{decision.reason}</span> },
        { label: 'Difetti residui', value: optional(decision.residualDefects) },
        { label: 'Capability permesse', value: optional(decision.allowedCapabilities) },
        { label: 'Budget approvato', value: decision.approvedBudgetEur === null ? 'Non indicato' : formatOptionalAmount(decision.approvedBudgetEur) },
        { label: 'Delega fino al', value: decision.delegationUntil === null ? 'Non indicata' : formatDate(decision.delegationUntil) },
        { label: 'Condizioni di revoca', value: optional(decision.revocationConditions) },
        ...(decision.decision === 'no_go' ? [{ label: 'Condizioni per ripresentarsi', value: optional(decision.resubmitConditions) }] : []),
        { label: 'Revisione', value: <GateReview decision={decision} /> },
        {
          label: 'Evidenze attestate',
          value:
            decision.attested.length === 0 ? (
              'Nessuna'
            ) : (
              <ul className="gate-plain-list">
                {decision.attested.map((item) => (
                  <li key={item.code}>
                    {gateEvidenceText(item.code).title}
                    {item.note && <span className="report-plain"> — {item.note}</span>}
                  </li>
                ))}
              </ul>
            ),
        },
        {
          label: 'Confermate senza il dato',
          value:
            decision.acknowledgedUnmet.length === 0 ? (
              'Nessuna'
            ) : (
              <ul className="gate-plain-list">
                {decision.acknowledgedUnmet.map((code) => (
                  <li key={code}>{gateEvidenceText(code).title}</li>
                ))}
              </ul>
            ),
        },
        { label: 'Impronta della fotografia', value: <HashView hash={decision.evidenceHash} /> },
      ]}
    />
  );
}

/** Fotografia delle evidenze salvata nel verbale: quando, esiti e conteggi, senza rimandi (vale quel momento). */
export function GateSnapshot({ snapshot }: { snapshot: GateEvidenceSnapshotResponse }) {
  const facts = Object.entries(snapshot.facts);
  return (
    <>
      <p className="card-note">
        Valutate il {formatDateTime(snapshot.evaluatedAt)} (formato {snapshot.schemaVersion}): i dati di adesso possono essere diversi.
      </p>
      <GateEvidenceList evidence={snapshot.evidence} links={false} />
      <section className="gate-facts" aria-label="Conteggi della fotografia">
        <p className="gate-facts-title">Tutti i conteggi della fotografia</p>
        <dl className="ui-dl">
          {facts.map(([key, value]) => (
            <div key={key} className="ui-dl-row">
              <dt>
                <code className="gov-code">{key}</code>
              </dt>
              <dd>{typeof value === 'boolean' ? (value ? 'sì' : 'no') : String(value)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

/** Storia dei verbali di un gate (forma a schede sotto 56rem di riquadro). */
export function GateDecisionTable({ gate, items }: { gate: GateKeyValue; items: readonly GateDecisionResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Verbali del gate {gate}, dal più recente</caption>
        <thead>
          <tr>
            <th scope="col">Verbale</th>
            <th scope="col">Decisione</th>
            <th scope="col">Versione rilasciata</th>
            <th scope="col">Firmato</th>
            <th scope="col">Revisione</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td data-label="Verbale">
                <Link href={gateDecisionHref(gate, item.id)}>Verbale {item.version}</Link>
              </td>
              <td data-label="Decisione">
                <GateDecisionPill decision={item.decision} />
              </td>
              <td data-label="Versione rilasciata" className="report-plain">
                {item.releasedVersion}
              </td>
              <td data-label="Firmato">
                {formatDateTime(item.decidedAt)} · <span className="report-plain">{item.ownerName}</span>
              </td>
              <td data-label="Revisione">
                <GateReview decision={item} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Il verbale come documento: stesso contenuto a schermo e in stampa (`@media print` toglie fascia, schede e pulsanti). */
export function GateDecisionDocument({ decision }: { decision: GateDecisionDetailResponse }) {
  return (
    <article className="gate-document" aria-label={`Verbale ${decision.version} del gate ${decision.gateKey}`}>
      <div className="gate-print-actions">
        <PrintButton />
      </div>
      <GateDocumentNote />
      <Card title={`Gate ${decision.gateKey} · verbale ${decision.version}`} action={<GateDecisionPill decision={decision.decision} />}>
        <GateDecisionData decision={decision} />
      </Card>
      <Card title="Fotografia delle evidenze">
        <GateSnapshot snapshot={decision.evidenceSnapshot} />
      </Card>
    </article>
  );
}
