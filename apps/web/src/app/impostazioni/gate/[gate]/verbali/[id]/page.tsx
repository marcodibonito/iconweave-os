// Verbale di un gate in forma stampabile (`@media print` in globals.css: senza fascia, intestazione, schede né
// pulsanti): dati firmati dal proprietario, fotografia delle evidenze di quel momento e impronta intera copiabile.
// Tutto come testo semplice. Il verbale è un documento: non cambia policy, capability, budget né autonomia.
import type { GateDecisionDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { GateDecisionDocument } from '../../../../../../components/gates';
import { Notice } from '../../../../../../components/ui';
import { apiGet } from '../../../../../../lib/api-data';
import { GATE_OUTCOMES, gateDecisionHref, gateHref, readGateParam } from '../../../../../../lib/gate-labels';
import type { SearchParams } from '../../../../../../lib/list-params';
import { readOutcome } from '../../../../../../lib/model-forms';
import { requireOwner } from '../../../../../../lib/session';
import { ServiceUnavailable } from '../../../../../service-unavailable';
import { SettingsFrame } from '../../../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Verbale di un gate · Iconweave OS' };

export default async function GateDecisionPage({
  params,
  searchParams,
}: {
  params: Promise<{ gate: string; id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { gate: gateParam, id } = await params;
  const gateKey = readGateParam(gateParam);
  if (gateKey === null) notFound();
  const href = gateDecisionHref(gateKey, id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<GateDecisionDetailResponse>(`/gates/${gateKey}/decisions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  const back = { href: gateHref(gateKey), label: `Gate ${gateKey}` };
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="gate" title="Verbale" back={back}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const decision = result.data;
  const outcome = readOutcome(GATE_OUTCOMES, (await searchParams).esito);
  return (
    <SettingsFrame tab="gate" title={`Verbale ${decision.version} del gate ${decision.gateKey}`} back={back}>
      {outcome && <Notice tone={GATE_OUTCOMES[outcome].tone}>{GATE_OUTCOMES[outcome].text}</Notice>}
      <GateDecisionDocument decision={decision} />
    </SettingsFrame>
  );
}
