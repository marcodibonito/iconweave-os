// Bilancio gestionale (puntata 60): competenza, cassa, saldi a fine mese, crediti e debiti aperti e confronto con l'anno
// prima, tutto calcolato dall'API (`GET /management-accounts?year=AAAA`, codice deterministico sui dati registrati, mai
// salvato). La pagina mostra i numeri come arrivano, con i rimandi agli elenchi da cui vengono; nessun calcolo qui.
import type { ManagementAccountsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import {
  BalancesTable,
  CashTable,
  ComparisonTable,
  CompetenceNotes,
  CompetenceTable,
  CoverageTable,
  HowToReadManagement,
  OpenPositionsTable,
} from '../../components/management-accounts';
import { buttonClass, Card, Notice, PageHeader } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { formatDate, formatDateTime } from '../../lib/format';
import type { SearchParams } from '../../lib/list-params';
import { MANAGEMENT_BASE, MANAGEMENT_NOTE, managementCsvHref, readManagementYear, VAT_RATES_HREF, yearInRange } from '../../lib/management-accounts-labels';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bilancio · Iconweave OS' };

export default async function ManagementAccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={MANAGEMENT_BASE} />;
  const year = readManagementYear(await searchParams);
  const retry = year === null ? MANAGEMENT_BASE : `${MANAGEMENT_BASE}?anno=${year}`;
  const result = await apiGet<ManagementAccountsResponse>(`/management-accounts${year === null ? '' : `?year=${year}`}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={retry} />;
  if (result.kind === 'error') {
    return (
      <WorkPage section="bilancio" header={<PageHeader eyebrow="Amministrazione" title="Bilancio gestionale" />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  return <ManagementAccountsView data={result.data} />;
}

/** Il bilancio dell’anno. */
function ManagementAccountsView({ data }: { data: ManagementAccountsResponse }) {
  return (
    <WorkPage section="bilancio" header={<Header data={data} />}>
      <Notice tone="info">
        {data.disclaimer}. {MANAGEMENT_NOTE}
      </Notice>
      <Card title={`Competenza ${data.year}`}>
        <p className="card-note">Ricavi e costi per data del documento o della spesa, imponibile in euro.</p>
        <CompetenceTable data={data} />
        <CompetenceNotes data={data} />
      </Card>
      <Card title={`Cassa ${data.year}`}>
        <p className="card-note">Entrate e uscite dei conti di banca e PayPal per data contabile; giroconti esclusi.</p>
        <CashTable data={data} />
        {data.cash.partiallyMatched.movements > 0 && (
          <p className="card-note">
            {data.cash.partiallyMatched.movements} movimenti abbinati in parte: la parte non abbinata sta in «Altre entrate» o «Da classificare».
          </p>
        )}
        <h3 className="fin-sub">Copertura degli estratti</h3>
        <CoverageTable data={data} />
      </Card>
      <Card title="Saldi a fine mese">
        <p className="card-note">Dal saldo finale di un estratto che copre il giorno, meno i movimenti successivi fino alla fine dell’estratto.</p>
        <BalancesTable data={data} />
      </Card>
      <Card title={`Crediti e debiti aperti al ${formatDate(data.today, 'long')}`}>
        <OpenPositionsTable data={data} />
      </Card>
      <Card title={`Confronto con il ${data.comparison.previousYear}`}>
        <ComparisonTable data={data} />
      </Card>
      <Card title="Come leggere questi numeri">
        <HowToReadManagement data={data} />
      </Card>
    </WorkPage>
  );
}

function Header({ data }: { data: ManagementAccountsResponse }) {
  const yearHref = (target: number) => `${MANAGEMENT_BASE}?anno=${target}`;
  const prev = data.year - 1;
  const next = data.year + 1;
  return (
    <PageHeader
      eyebrow="Amministrazione · calcolato dai dati registrati"
      title={`Bilancio gestionale ${data.year}`}
      meta={
        <>
          <span>Dati al {formatDate(data.today, 'long')}</span>
          <span>Calcolato il {formatDateTime(data.generatedAt)}</span>
          <Link href={VAT_RATES_HREF}>Aliquote presunte delle spese</Link>
        </>
      }
      actions={
        <div className="mgmt-actions">
          <nav className="fin-years" aria-label="Anno del bilancio">
            {yearInRange(prev) && (
              <Link href={yearHref(prev)} className={buttonClass('secondary', 'sm')} aria-label={`Anno precedente: ${prev}`}>
                <span aria-hidden="true">←</span> {prev}
              </Link>
            )}
            {data.year !== data.currentYear && (
              <Link href={MANAGEMENT_BASE} className={buttonClass('ghost', 'sm')}>
                Anno in corso ({data.currentYear})
              </Link>
            )}
            {yearInRange(next) && (
              <Link href={yearHref(next)} className={buttonClass('secondary', 'sm')} aria-label={`Anno successivo: ${next}`}>
                {next} <span aria-hidden="true">→</span>
              </Link>
            )}
          </nav>
          <a href={managementCsvHref(data.year)} className={buttonClass('primary', 'sm')} download>
            Scarica il CSV
          </a>
        </div>
      }
    />
  );
}
