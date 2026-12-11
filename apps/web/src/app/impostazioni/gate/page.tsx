// Gate G1–G5 (baseline v3.2, sezione 28): un riquadro per gate con le evidenze contate per esito, l'ultimo verbale e la
// revisione scaduta in evidenza. Il sistema mostra le evidenze, il proprietario firma il verbale nella pagina del gate;
// nessuna parte di questa pagina dice che un gate è superato, e il verbale non concede nulla (può fermare una delega).
import type { GateListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { GateDocumentNote, GateSummaryCard } from '../../../components/gates';
import { buttonClass, Notice } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { GATE_GUIDE_HREF, GATE_GUIDE_LINE } from '../../../lib/gate-guide';
import { GATE_INTRO, GATES_HREF } from '../../../lib/gate-labels';
import { GO_NO_GO_HREF } from '../../../lib/go-no-go-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Gate · Impostazioni · Iconweave OS' };

export default async function GatesPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={GATES_HREF} />;
  const result = await apiGet<GateListResponse>('/gates');
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={GATES_HREF} />;
  const data = result.kind === 'ok' ? result.data : null;
  return (
    <SettingsFrame
      tab="gate"
      title="Gate e verbali"
      meta={data ? <span>Evidenze valutate il {formatDateTime(data.evaluatedAt)}</span> : undefined}
    >
      <GateDocumentNote />
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa questa pagina.</strong> {GATE_INTRO}
      </p>
      <p className="gate-go-no-go-link">
        <Link href={GATE_GUIDE_HREF} className={buttonClass('secondary', 'sm')}>
          Apri la guida al verbale
        </Link>{' '}
        {GATE_GUIDE_LINE}
      </p>
      <p className="gate-go-no-go-link">
        <Link href={GO_NO_GO_HREF} className={buttonClass('secondary', 'sm')}>
          Apri il dossier del Go/No-Go
        </Link>{' '}
        Evidenze di tutti i gate, checklist di accettazione e condizioni di stop in una pagina sola, da stampare.
      </p>
      {data === null ? (
        <Notice tone="error">{result.kind === 'error' ? result.message : 'Gate non disponibili.'}</Notice>
      ) : (
        <>
          {data.reviewOverdue > 0 && (
            <Notice tone="error">
              {countLabel(data.reviewOverdue, 'gate ha', 'gate hanno')} l’ultimo verbale con la data di revisione passata: rivedi la decisione e
              firma un verbale nuovo se serve.
            </Notice>
          )}
          <div className="gate-grid">
            {data.gates.map((gate) => (
              <GateSummaryCard key={gate.gateKey} gate={gate} />
            ))}
          </div>
        </>
      )}
    </SettingsFrame>
  );
}
