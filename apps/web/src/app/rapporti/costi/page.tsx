// Costo degli agenti confrontato con il lavoro manuale, per mese o per anno (`?anno=AAAA&mese=MM`, periodo prima e dopo
// come link veri). Numeri dall'API (`GET /agent-reports/costs`), calcolati alla lettura e mai salvati; i valori mancanti
// col motivo in parole. Il confronto usa il riferimento manuale dichiarato dal proprietario: è una stima sul suo
// campione, mai un risparmio misurato.
import type { AgentCostResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { AgentCostTable } from '../../../components/agent-cost';
import { buttonClass, Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import {
  AGENT_COST_NOTE,
  AGENT_COSTS_HREF,
  costsApiPath,
  costsHref,
  MANUAL_BASELINE_HREF,
  MIN_SAMPLE_NOTE,
  neighbourPeriods,
  periodText,
  readCostPeriod,
} from '../../../lib/agent-cost-labels';
import { REPORTS_HREF } from '../../../lib/agent-report-labels';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Costo degli agenti · Rapporti · Iconweave OS' };

export default async function AgentCostsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={AGENT_COSTS_HREF} />;
  const period = readCostPeriod(await searchParams);
  const retry = period.year === null ? AGENT_COSTS_HREF : costsHref(period.year, period.month);
  const result = await apiGet<AgentCostResponse>(costsApiPath(period));
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={retry} />;
  const back = { href: REPORTS_HREF, label: 'Rapporti' };
  if (result.kind === 'error') {
    return (
      <WorkPage section="rapporti" header={<PageHeader eyebrow="Giornata · Rapporti" title="Costo degli agenti" back={back} />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const data = result.data;
  const { prev, next } = neighbourPeriods(data.year, data.month);
  const label = (target: { year: number; month: number | null }) => periodText(target.year, target.month);

  return (
    <WorkPage
      section="rapporti"
      header={
        <PageHeader
          eyebrow="Giornata · Rapporti · calcolato dai dati registrati"
          title={`Costo degli agenti: ${periodText(data.year, data.month)}`}
          back={back}
          meta={<span>Calcolato il {formatDateTime(data.computedAt)}</span>}
          actions={
            <nav className="fin-years" aria-label="Periodo degli indicatori">
              {prev && (
                <Link href={costsHref(prev.year, prev.month)} className={buttonClass('secondary', 'sm')} aria-label={`Periodo precedente: ${label(prev)}`}>
                  <span aria-hidden="true">←</span> {label(prev)}
                </Link>
              )}
              {data.month === null ? (
                <Link href={costsHref(data.year, 1)} className={buttonClass('ghost', 'sm')}>
                  Mese per mese
                </Link>
              ) : (
                <Link href={costsHref(data.year, null)} className={buttonClass('ghost', 'sm')}>
                  Tutto il {data.year}
                </Link>
              )}
              {next && (
                <Link href={costsHref(next.year, next.month)} className={buttonClass('secondary', 'sm')} aria-label={`Periodo successivo: ${label(next)}`}>
                  {label(next)} <span aria-hidden="true">→</span>
                </Link>
              )}
            </nav>
          }
        />
      }
    >
      <p className="gov-uncertain model-intro">
        <strong>Come leggere questi numeri.</strong> {AGENT_COST_NOTE} {MIN_SAMPLE_NOTE(data.minSample)} Il periodo conta i rapporti
        chiesti dal {data.period.from} al giorno prima del {data.period.until}, nel fuso di Roma; il giudizio che vale è l’ultimo.
      </p>
      <Card title="Indicatori per compito">
        <AgentCostTable costs={data} />
        <p className="card-note">
          Il riferimento manuale di ogni compito lo dichiari in <Link href={MANUAL_BASELINE_HREF}>Riferimento manuale</Link>; il giudizio
          lo dai dalla scheda di ogni rapporto completato.
        </p>
      </Card>
    </WorkPage>
  );
}
