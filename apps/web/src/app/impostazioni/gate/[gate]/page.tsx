// Un gate (G1–G5): evidenze in parole con l'esito mai solo nel colore, il motivo e i rimandi ai dati; il modulo del
// verbale (decisione, campi della sezione 28, attestazioni, conferme delle evidenze senza il dato solo con un Go,
// condizioni per ripresentarsi solo con un No-Go) e la storia dei verbali a pagine con la regola comune degli elenchi.
// Un conflitto di versione ricarica la pagina con `?esito=`. Il verbale non concede nulla; può fermare una delega.
import type { GateDecisionResponse, GateDetailResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { GateDecisionForm } from '../../../../components/gate-decision-form';
import { GateCounts, GateDecisionPill, GateDecisionTable, GateDocumentNote, GateEvidenceList, GateReview } from '../../../../components/gates';
import { SparkIcon } from '../../../../components/icons';
import { Card, DataList, EmptyState, Notice, Pagination } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { gateGuideHref } from '../../../../lib/gate-guide';
import { GATE_OUTCOMES, GATES_HREF, gateDecisionHref, gateHref, readGateParam } from '../../../../lib/gate-labels';
import { romeToday } from '../../../../lib/initiative-journal-labels';
import { apiListQuery, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { saveGateDecision } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Gate · Impostazioni · Iconweave OS' };

export default async function GatePage({ params, searchParams }: { params: Promise<{ gate: string }>; searchParams: Promise<SearchParams> }) {
  const gateKey = readGateParam((await params).gate);
  if (gateKey === null) notFound();
  const BASE = gateHref(gateKey);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const listParams = readListParams(search);
  listParams.q = '';
  const [detail, decisions] = await Promise.all([
    apiGet<GateDetailResponse>(`/gates/${gateKey}`),
    apiGet<ListResponse<GateDecisionResponse>>(`/gates/${gateKey}/decisions${apiListQuery(listParams)}`),
  ]);
  if (detail.kind === 'not-found') notFound();
  if (detail.kind === 'unreachable') return <ServiceUnavailable retryHref={BASE} />;
  const back = { href: GATES_HREF, label: 'Gate' };
  if (detail.kind === 'error') {
    return (
      <SettingsFrame tab="gate" title={`Gate ${gateKey}`} back={back}>
        <Notice tone="error">{detail.message}</Notice>
      </SettingsFrame>
    );
  }
  const gate = detail.data;
  const outcome = readOutcome(GATE_OUTCOMES, search.esito);
  const latest = gate.latestDecision;

  return (
    <SettingsFrame
      tab="gate"
      title={`${gate.gateKey} · ${gate.name}`}
      back={back}
      meta={<span>Evidenze valutate il {formatDateTime(gate.evaluatedAt)} · {latest ? `verbale ${latest.version}` : 'nessun verbale'}</span>}
    >
      {outcome && <Notice tone={GATE_OUTCOMES[outcome].tone}>{GATE_OUTCOMES[outcome].text}</Notice>}
      <GateDocumentNote />
      <div className="grid">
        <Card title="Che cosa chiede la baseline" className="span-12">
          <DataList
            items={[
              { label: 'Evidenza minima', value: gate.minimumEvidence },
              { label: 'Decisione prevista', value: gate.baselineDecision },
              { label: 'Evidenze adesso', value: <GateCounts counts={gate.counts} /> },
            ]}
          />
        </Card>
        <Card title="Evidenze" className="span-12" id="evidenze">
          <GateEvidenceList evidence={gate.evidence} />
        </Card>
        {latest && (
          <Card title="Ultimo verbale" className="span-12" action={<GateDecisionPill decision={latest.decision} />}>
            {latest.reviewOverdue && (
              <Notice tone="error">La data di revisione di questo verbale è passata: rivedi la decisione e firma un verbale nuovo se serve.</Notice>
            )}
            <DataList
              items={[
                { label: 'Verbale', value: <Link href={gateDecisionHref(gate.gateKey, latest.id)}>Verbale {latest.version}</Link> },
                { label: 'Versione rilasciata', value: <span className="report-plain">{latest.releasedVersion}</span> },
                { label: 'Firmato il', value: formatDateTime(latest.decidedAt) },
                { label: 'Revisione', value: <GateReview decision={latest} /> },
              ]}
            />
          </Card>
        )}
        <Card title={latest ? 'Firma un verbale nuovo' : 'Firma il primo verbale'} className="span-12" id="verbale">
          <p className="gate-go-no-go-link">
            <Link href={gateGuideHref(gate.gateKey)}>Guida al verbale di {gate.gateKey}</Link> Che cosa manca, come verificare le attestazioni e
            che cosa comporta ciascuna decisione.
          </p>
          <GateDecisionForm gate={gate} action={saveGateDecision.bind(null, gate.gateKey)} today={romeToday(new Date(gate.evaluatedAt))} />
        </Card>
        <Card title="Storia dei verbali" className="span-12">
          {decisions.kind !== 'ok' ? (
            <Notice tone="error">{decisions.kind === 'error' ? decisions.message : 'Storia non disponibile.'}</Notice>
          ) : decisions.data.items.length === 0 ? (
            <EmptyState icon={<SparkIcon size={26} />} title="Nessun verbale">
              Il primo verbale nasce quando lo firmi con il modulo qui sopra; ogni verbale nuovo si aggiunge, nessuno si modifica.
            </EmptyState>
          ) : (
            <HistoryBody BASE={BASE} data={decisions.data} params={listParams} gate={gate.gateKey} />
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

function HistoryBody({ BASE, data, params, gate }: { BASE: string; data: ListResponse<GateDecisionResponse>; params: ListParams; gate: GateDetailResponse['gateKey'] }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <GateDecisionTable gate={gate} items={data.items} />
      <Pagination {...summary} />
    </>
  );
}
