// Guida al primo verbale (puntata 83): da dove partire (stato dei gate nell'ordine della baseline), per ogni gate le
// evidenze del sistema senza il dato con il rimedio, le attestazioni con il modo di verificarle, le note del proprietario
// e le decisioni possibili con ciò che comportano, poi il rimando al modulo del verbale di sempre. Solo aspetto: le parole
// stanno in lib/gate-guide.ts, le evidenze le valuta l'API. Nessun testo qui decide, propone una decisione o dà un
// verdetto; nessun campo del verbale viene compilato. Una lettura non riuscita lascia in piedi le parti fisse della guida.
import { GATE_DECISION_VALUES, GATE_KEY_VALUES, type GateKeyValue, type GoNoGoResponse } from '@iconweave/contracts';
import Link from 'next/link';
import {
  GATE_GUIDE_DECISIONS,
  GATE_GUIDE_DELEGATION_NOTE,
  GATE_GUIDE_GATE_NOTES,
  GATE_GUIDE_NOTE,
  GATE_GUIDE_ORDER,
  type GateGuideAttestation,
  type GateGuideLink,
  type GateGuideProof,
  type GateGuideRow,
  type GateGuideSystemItem,
  type GateRemedy,
  gateFormHref,
  gateGuideAnchor,
  gateGuideAttestations,
  gateGuideLinkHref,
  gateGuideRows,
  gateGuideStatus,
  gateGuideSystemItems,
} from '../lib/gate-guide';
import { GATE_DECISION_TEXT, GATE_OUTCOME_TEXT, GATE_REASON_TEXT, gateDecisionHref, gateEvidenceText, gateHref } from '../lib/gate-labels';
import { formatDateTime } from '../lib/format';
import { CollapsibleCard } from './collapsible-card';
import { GateCounts, GateDecisionPill } from './gates';
import { GateGuideNotesEditor } from './gate-guide-notes';
import { buttonClass, Card, Notice, Pill } from './ui';

const GATE_NAMES: Readonly<Record<GateKeyValue, string>> = {
  G1: 'Fondazioni',
  G2: 'Operatività',
  G3: 'Sostituibilità',
  G4: 'Autonomia',
  G5: 'Continuità',
};

export function GateGuideNote() {
  return (
    <div className="gate-note" role="note">
      {GATE_GUIDE_NOTE.map((line) => (
        <p key={line} className="go-no-go-note-line">
          {line}
        </p>
      ))}
    </div>
  );
}

function LinkList({ links }: { links: readonly GateGuideLink[] }) {
  if (links.length === 0) return null;
  return (
    <ul className="gate-guide-links" aria-label="Rimandi">
      {links.map((link) => {
        const href = gateGuideLinkHref(link);
        return (
          <li key={href}>
            <Link href={href}>{link.label}</Link>
          </li>
        );
      })}
    </ul>
  );
}

function Commands({ commands }: { commands: readonly string[] }) {
  if (commands.length === 0) return null;
  return (
    <p className="gate-guide-text">
      Nel tuo terminale:{' '}
      {commands.map((command, index) => (
        <span key={command}>
          {index > 0 && ', '}
          <code className="gate-guide-code">{command}</code>
        </span>
      ))}
      .
    </p>
  );
}

export function GateGuideProofList({ proofs }: { proofs: readonly GateGuideProof[] }) {
  if (proofs.length === 0) return <p className="gate-guide-muted">Nessuna prova automatica la copre.</p>;
  return (
    <ul className="gate-guide-proofs" aria-label="Prove automatiche">
      {proofs.map((proof) => (
        <li key={`${proof.file}|${proof.name}`}>
          <code className="gate-guide-code">{proof.file}</code> · «{proof.name}»{proof.note ? ` · ${proof.note}` : ''}
        </li>
      ))}
    </ul>
  );
}

function Remedy({ remedy }: { remedy: GateRemedy | null }) {
  if (remedy === null) return <p className="gate-guide-muted">Rimedio non descritto nella guida: guarda la scheda del gate.</p>;
  return (
    <>
      <p className="gate-guide-text">
        <strong>Che cosa fare.</strong> {remedy.text}
      </p>
      {remedy.commands && <Commands commands={remedy.commands} />}
      {remedy.proofs && <GateGuideProofList proofs={remedy.proofs} />}
      <LinkList links={remedy.links} />
    </>
  );
}

/** Da dove partire: i cinque gate nell'ordine della baseline, con lo stato. Nessuno è indicato dal codice. */
export function GateGuideStartTable({ rows, idPrefix = '' }: { rows: readonly GateGuideRow[]; idPrefix?: string }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Gate G1–G5 nell’ordine della baseline: evidenze di oggi, attestazioni e ultimo verbale</caption>
        <thead>
          <tr>
            <th scope="col">Gate</th>
            <th scope="col">Evidenze di oggi</th>
            <th scope="col">Attestazioni</th>
            <th scope="col">Ultimo verbale</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.gateKey}>
              <td data-label="Gate">
                <Link href={`#${idPrefix}${gateGuideAnchor(row.gateKey)}`}>
                  {row.gateKey} · {row.name}
                </Link>
              </td>
              <td data-label="Evidenze di oggi">
                <GateCounts counts={row.counts} />
              </td>
              <td data-label="Attestazioni">
                {row.attestedInLatest} di {row.attestations} nell’ultimo verbale
                {row.attestationsUnavailable > 0 && ` · ${row.attestationsUnavailable} oggi non si possono dare (D01)`}
              </td>
              <td data-label="Ultimo verbale">
                {row.latestDecision ? (
                  <span className="go-no-go-decision">
                    <GateDecisionPill decision={row.latestDecision.decision} />{' '}
                    <Link href={gateDecisionHref(row.gateKey, row.latestDecision.id)}>
                      Verbale {row.latestDecision.version} del {formatDateTime(row.latestDecision.decidedAt)}
                    </Link>
                    {row.latestDecision.reviewOverdue && <Pill tone="danger">Revisione scaduta</Pill>}
                  </span>
                ) : (
                  'Nessun verbale'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SystemItems({ items }: { items: readonly GateGuideSystemItem[] | null }) {
  if (items === null) return <p className="gate-guide-muted">Non disponibili: la lettura delle evidenze non è riuscita. Ricarica la pagina più tardi.</p>;
  if (items.length === 0) return <p className="gate-guide-muted">Adesso il sistema trova il dato per tutte le sue evidenze di questo gate.</p>;
  return (
    <ul className="gate-guide-list">
      {items.map((item) => {
        const status = GATE_OUTCOME_TEXT[item.outcome];
        return (
          <li key={item.code} className="gate-guide-item">
            <div className="gate-guide-head">
              <span className="gate-evidence-title">{gateEvidenceText(item.code).title}</span>
              <Pill tone={status.tone}>
                <span aria-hidden="true">{status.symbol}</span> {status.label}
              </Pill>
            </div>
            <p className="gate-guide-text">
              <strong>Che cosa vuol dire.</strong> {item.reason ? GATE_REASON_TEXT[item.reason] : gateEvidenceText(item.code).text}
            </p>
            <Remedy remedy={item.remedy} />
          </li>
        );
      })}
    </ul>
  );
}

function AttestationStatus({ attestation }: { attestation: GateGuideAttestation }) {
  if (attestation.guide?.availableToday === false) return <Pill tone="warning">Oggi non si può attestare</Pill>;
  if (attestation.attestedInLatest === null) return <Pill tone="neutral">Stato non letto</Pill>;
  return attestation.attestedInLatest ? <Pill tone="neutral">Attestata nell’ultimo verbale</Pill> : <Pill tone="neutral">Non ancora attestata</Pill>;
}

function Attestations({ attestations }: { attestations: readonly GateGuideAttestation[] }) {
  if (attestations.length === 0) return <p className="gate-guide-muted">Questo gate non ha attestazioni.</p>;
  return (
    <ul className="gate-guide-list">
      {attestations.map((attestation) => {
        const text = gateEvidenceText(attestation.code);
        const guide = attestation.guide;
        return (
          <li key={attestation.code} className="gate-guide-item">
            <div className="gate-guide-head">
              <span className="gate-evidence-title">{text.title}</span>
              <AttestationStatus attestation={attestation} />
            </div>
            <p className="gate-guide-text">{text.text}</p>
            {guide === null ? (
              <p className="gate-guide-muted">Come verificarla non è descritto nella guida.</p>
            ) : (
              <>
                {guide.unavailableReason && <p className="gate-guide-text">{guide.unavailableReason}</p>}
                <p className="gate-guide-text">
                  <strong>Come verificarla.</strong> {guide.how}
                </p>
                <GateGuideProofList proofs={guide.proofs} />
                <Commands commands={guide.commands} />
                {guide.reports.map((report) => (
                  <p key={report} className="gate-guide-text">
                    <strong>Da citare nella nota.</strong> {report}
                  </p>
                ))}
                <LinkList links={guide.links} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Le tre decisioni possibili, con ciò che comportano e che cosa il modulo chiederà; nessuna è indicata. */
export function GateGuideDecisions({ unmet }: { unmet: readonly string[] | null }) {
  return (
    <>
      <div className="gate-guide-decisions">
        {GATE_DECISION_VALUES.map((decision) => {
          const text = GATE_GUIDE_DECISIONS[decision];
          return (
            <section key={decision} className="gate-guide-decision" aria-label={GATE_DECISION_TEXT[decision].label}>
              <GateDecisionPill decision={decision} />
              <p className="gate-guide-text">{text.means}</p>
              <ul>
                {text.implies.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="gate-guide-text">
                <strong>Che cosa chiede il modulo.</strong> {text.asks}
              </p>
            </section>
          );
        })}
      </div>
      {unmet === null ? (
        <p className="gate-guide-muted">Quali evidenze andrebbero confermate oggi non si sa: la lettura non è riuscita.</p>
      ) : unmet.length === 0 ? (
        <p className="gate-guide-muted">Oggi, con un Go o un Go con perimetro limitato, non ci sarebbe nessuna evidenza del sistema da confermare.</p>
      ) : (
        <p className="gate-guide-text">
          Oggi, con un Go o un Go con perimetro limitato, il modulo chiederebbe di confermare:{' '}
          {unmet.map((code) => gateEvidenceText(code).title).join('; ')}.
        </p>
      )}
      <p className="gate-guide-muted">{GATE_GUIDE_DELEGATION_NOTE}</p>
    </>
  );
}

/** Sezione di un gate, comprimibile (chiusa all'apertura; la apre l'ancora `#guida-G…`). */
export function GateGuideSection({
  gate,
  row,
  dossier,
  idPrefix = '',
}: {
  gate: GateKeyValue;
  row: GateGuideRow | null;
  dossier: GoNoGoResponse | null;
  idPrefix?: string;
}) {
  const items = dossier ? gateGuideSystemItems(dossier, gate) : null;
  const attestations = gateGuideAttestations(dossier, gate);
  const noteCodes = attestations.filter((item) => item.guide?.availableToday !== false).map((item) => item.code);
  const notes = GATE_GUIDE_GATE_NOTES[gate] ?? [];
  return (
    <CollapsibleCard
      id={`${idPrefix}${gateGuideAnchor(gate)}`}
      title={`${gate} · ${row?.name ?? GATE_NAMES[gate]}`}
      status={row ? gateGuideStatus(row) : 'stato non letto'}
    >
      <div className="gate-guide-section">
        {notes.length > 0 && (
          <div className="gate-note" role="note">
            {notes.map((line) => (
              <p key={line} className="go-no-go-note-line">
                {line}
              </p>
            ))}
          </div>
        )}
        <h3 className="gate-guide-heading">Evidenze del sistema senza il dato</h3>
        <SystemItems items={items} />
        <h3 className="gate-guide-heading">Attestazioni</h3>
        <Attestations attestations={attestations} />
        <h3 className="gate-guide-heading">Le tue note per il verbale</h3>
        <GateGuideNotesEditor gate={gate} codes={noteCodes} />
        <h3 className="gate-guide-heading">Decisioni possibili</h3>
        <GateGuideDecisions unmet={items === null ? null : items.map((item) => item.code)} />
        <div className="gate-guide-actions">
          <Link href={gateFormHref(gate)} className={buttonClass('secondary', 'sm')}>
            Apri il modulo del verbale di {gate}
          </Link>
          <Link href={gateHref(gate)}>Scheda del gate {gate}</Link>
        </div>
      </div>
    </CollapsibleCard>
  );
}

/** La guida intera: avvertenza, da dove partire, una sezione per gate. Con `dossier` nullo restano le parti fisse. */
/** `idPrefix` distingue le ancore quando la guida compare più volte nella stessa pagina (la demo). */
export function GateGuideDocument({ dossier, error, idPrefix = '' }: { dossier: GoNoGoResponse | null; error?: string; idPrefix?: string }) {
  const rows = dossier ? gateGuideRows(dossier) : null;
  return (
    <div className="gate-guide">
      <GateGuideNote />
      {dossier === null && <Notice tone="error">{error ?? 'Le evidenze di oggi non sono disponibili.'} La guida resta leggibile, senza lo stato dei gate.</Notice>}
      <Card title="Da dove partire">
        {GATE_GUIDE_ORDER.map((line) => (
          <p key={line} className="gate-guide-text">
            {line}
          </p>
        ))}
        {rows && <GateGuideStartTable rows={rows} idPrefix={idPrefix} />}
      </Card>
      {GATE_KEY_VALUES.map((gate) => (
        <GateGuideSection key={gate} gate={gate} row={rows?.find((row) => row.gateKey === gate) ?? null} dossier={dossier} idPrefix={idPrefix} />
      ))}
    </div>
  );
}
