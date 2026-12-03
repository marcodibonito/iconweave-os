// Dossier del Go/No-Go (baseline v3.2, sezioni 28 e 31): raccoglie in un posto solo le evidenze di oggi e l'ultimo
// verbale di ogni gate, la checklist di accettazione voce per voce, le condizioni di stop e che cosa manca. Sola
// lettura: la pagina non decide nulla e non dice mai che un gate è a posto; la decisione resta nei verbali del
// proprietario, uno per gate. Stampabile come il verbale.
import type { GoNoGoResponse } from '@iconweave/contracts';
import { GoNoGoDocument } from '../../../../components/go-no-go';
import { Notice } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { GATES_HREF } from '../../../../lib/gate-labels';
import { GO_NO_GO_HREF, GO_NO_GO_TITLE } from '../../../../lib/go-no-go-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Go/No-Go · Gate · Iconweave OS' };

export default async function GoNoGoPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={GO_NO_GO_HREF} />;
  const result = await apiGet<GoNoGoResponse>('/gates/go-no-go');
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={GO_NO_GO_HREF} />;
  const back = { href: GATES_HREF, label: 'Gate' };
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="gate" title={GO_NO_GO_TITLE} back={back}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  return (
    <SettingsFrame tab="gate" title={GO_NO_GO_TITLE} back={back} meta={<span>Evidenze valutate il {formatDateTime(result.data.evaluatedAt)}</span>}>
      <GoNoGoDocument dossier={result.data} />
    </SettingsFrame>
  );
}
