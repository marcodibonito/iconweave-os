// Guida al primo verbale (puntata 83; baseline v3.2, sezioni 27, 28 e 29): da dove partire, che cosa manca per ogni
// evidenza e come rimediare, come verificare le attestazioni, che cosa comporta ciascuna decisione. Sola lettura del
// dossier del Go/No-Go (`GET /gates/go-no-go`, gli stessi numeri della pagina dei gate): la guida non decide, non propone
// una decisione e porta al modulo del verbale di sempre senza compilarlo. Una lettura non riuscita lascia in piedi la
// guida senza lo stato dei gate.
import type { GoNoGoResponse } from '@iconweave/contracts';
import { GateGuideDocument } from '../../../../components/gate-guide';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { GATE_GUIDE_HREF, GATE_GUIDE_TITLE } from '../../../../lib/gate-guide';
import { GATES_HREF } from '../../../../lib/gate-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Guida al verbale · Gate · Iconweave OS' };

export default async function GateGuidePage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={GATE_GUIDE_HREF} />;
  const result = await apiGet<GoNoGoResponse>('/gates/go-no-go');
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={GATE_GUIDE_HREF} />;
  const back = { href: GATES_HREF, label: 'Gate' };
  if (result.kind !== 'ok') {
    return (
      <SettingsFrame tab="gate" title={GATE_GUIDE_TITLE} back={back}>
        <GateGuideDocument dossier={null} error={result.kind === 'error' ? result.message : 'Le evidenze di oggi non sono disponibili.'} />
      </SettingsFrame>
    );
  }
  return (
    <SettingsFrame tab="gate" title={GATE_GUIDE_TITLE} back={back} meta={<span>Evidenze valutate il {formatDateTime(result.data.evaluatedAt)}</span>}>
      <GateGuideDocument dossier={result.data} />
    </SettingsFrame>
  );
}
