import { type ListResponse, type ModelCallResponse, modelCallOutcome, type ModelTaskResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CallAttribution, CallStatusPill, ModelsNav } from '../../../../../components/models';
import { Card, DataList, Notice, Pill } from '../../../../../components/ui';
import { apiGet } from '../../../../../lib/api-data';
import { formatDateTime } from '../../../../../lib/format';
import { agentText, callOutcomeLabel, dataClassText, denyText, regionText, ROUTE_TEXT } from '../../../../../lib/model-labels';
import { BUDGET_HREF, callBudgetLines } from '../../../../../lib/model-budget-labels';
import { callAttributionView } from '../../../../../lib/model-call-attribution-labels';
import { comparisonTaskText } from '../../../../../lib/model-comparison-labels';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { SettingsFrame } from '../../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Chiamata a un modello · Impostazioni · Iconweave OS' };

const BACK = { href: '/impostazioni/modelli/chiamate', label: 'Registro delle chiamate' };
const number = (value: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

export default async function ModelCallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/impostazioni/modelli/chiamate/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [result, tasks] = await Promise.all([
    apiGet<ModelCallResponse>(`/models/calls/${encodeURIComponent(id)}`),
    apiGet<ListResponse<ModelTaskResponse>>('/models/tasks'),
  ]);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="modelli" title="Chiamata a un modello" back={BACK}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const call = result.data;
  const budget = callBudgetLines(call);
  const interrupted = modelCallOutcome(call) === 'interrupted';
  const task = tasks.kind === 'ok' ? tasks.data.items.find((item) => item.key === call.taskKey) : undefined;
  const taskLabel = task?.label ?? comparisonTaskText(call.taskKey) ?? call.taskKey;

  return (
    <SettingsFrame
      tab="modelli"
      title="Chiamata a un modello"
      back={BACK}
      meta={
        <>
          <CallStatusPill call={call} />
          {call.forced && <Pill tone="orange">Forzata</Pill>}
          {interrupted && budget.charged !== null && <span>Addebitato {budget.charged}</span>}
          {call.attribution.kind === 'none' && <Pill tone="orange">Senza rapporto né confronto</Pill>}
          <span>{formatDateTime(call.startedAt)}</span>
        </>
      }
    >
      <ModelsNav active="chiamate" />
      <Notice tone={call.status === 'failed' && !interrupted ? 'error' : 'info'}>{callOutcomeLabel(call).text}</Notice>
      <Card title="Chiamata" className="span-12">
        <DataList
          items={[
            { label: 'Agente', value: agentText(call.agentKey) },
            { label: 'Compito', value: taskLabel },
            {
              label: 'Attribuita a',
              value: (
                <>
                  <CallAttribution attribution={call.attribution} taskLabel={taskLabel} />
                  <span className="ui-cell-detail">{callAttributionView(call.attribution).text}</span>
                </>
              ),
            },
            { label: 'Dati', value: dataClassText(call.dataClass) },
            {
              label: 'Voce',
              value: call.entry ? <Link href={`/impostazioni/modelli/catalogo/${call.entry.id}`}>{call.entry.label}</Link> : 'Nessuna (negata prima di scegliere una voce)',
            },
            { label: 'Strada e modello', value: call.route ? `${ROUTE_TEXT[call.route]}${call.modelId ? ` · ${call.modelId}` : ''}` : '—' },
            { label: 'Regione dei dati', value: call.entry ? regionText(call.region) : '—' },
            { label: 'Tentativo', value: call.attempt === null ? '—' : call.attempt === 1 ? 'Primo (voce principale)' : 'Secondo (voce di riserva)' },
            {
              label: 'Forzatura',
              value: call.forced ? (
                <Link href="/impostazioni/modelli/forzature">Ammessa da una forzatura della classe dei dati</Link>
              ) : (
                'No'
              ),
            },
            { label: 'Motivo del rifiuto', value: call.denyCode ? denyText(call.denyCode) : null },
            { label: "Codice d'errore", value: call.errorCode ? <code className="gov-code">{call.errorCode}</code> : null },
            { label: 'Rifiuto del modello', value: call.refusalCategory ? <code className="gov-code">{call.refusalCategory}</code> : null },
            {
              label: 'Token',
              value: call.usage
                ? `${number(call.usage.inputTokens)} in ingresso, ${number(call.usage.outputTokens)} in uscita, ${number(call.usage.cacheReadTokens)} letti dalla cache, ${number(call.usage.cacheWriteTokens)} scritti in cache`
                : null,
            },
            {
              label: 'Costo stimato',
              value: call.estimatedCost === null ? null : `${call.estimatedCost.replace('.', ',')} ${call.currency ?? ''} (dai prezzi del catalogo, non la fattura del fornitore)`,
            },
            { label: 'Prenotato sul tetto', value: budget.reserved },
            {
              label: 'Addebitato sul tetto',
              value: budget.charged === null ? null : <Link href={BUDGET_HREF}>{budget.charged}</Link>,
            },
            { label: 'Iniziata', value: formatDateTime(call.startedAt) },
            { label: 'Finita', value: call.finishedAt ? formatDateTime(call.finishedAt) : null },
            { label: 'Durata', value: call.durationMs === null ? null : `${number(call.durationMs)} ms` },
          ]}
        />
      </Card>
    </SettingsFrame>
  );
}
