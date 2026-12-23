// Consuntivo di una trattativa (`GET /opportunities/{id}/outcome`) e indicatori dell'anno
// (`GET /opportunities/outcomes/summary`), come li calcola l'API: percorso con le date, tempi con i motivi, costo degli
// agenti per compito, interventi del proprietario, margine previsto della versione inviata più recente e margine
// effettivo «non ancora misurabile». La pagina non calcola nulla: importi, tempi e percentuali come arrivano.
import type { OpportunityOutcomeResponse, OpportunityOutcomeSummaryResponse, OutcomeReportMark } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { reportHref } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import {
  ACTUAL_MARGIN_NOTE,
  agentCostText,
  closedStageLabel,
  closedWithoutDateText,
  costCountsText,
  countText,
  durationText,
  expectedMarginPercentText,
  expectedMarginText,
  hoursText,
  indicatorText,
  interventionLines,
  minSampleNote,
  NOT_REVENUE_NOTE,
  outcomeTaskLabel,
  percentText,
} from '../lib/outcome-labels';
import { PROPOSAL_STATUS } from '../lib/crm-labels';
import { interruptedCallsText } from '../lib/model-budget-labels';
import { DataList, Notice, Pill } from './ui';

/** Sezione della scheda della trattativa: legge il consuntivo e lo mostra, o dice che non è disponibile. */
export async function OpportunityOutcomeSection({ opportunityId }: { opportunityId: string }) {
  const result = await apiGet<OpportunityOutcomeResponse>(`/opportunities/${encodeURIComponent(opportunityId)}/outcome`);
  if (result.kind !== 'ok') return <Notice tone="error">Consuntivo non disponibile adesso: riprova più tardi.</Notice>;
  return <OpportunityOutcomeView outcome={result.data} />;
}

function reportMark(mark: OutcomeReportMark | null): ReactNode {
  if (!mark) return null;
  return (
    <>
      {formatDateTime(mark.at)} · <Link href={reportHref(mark.reportId)}>apri il rapporto</Link>
    </>
  );
}

export function OpportunityOutcomeView({ outcome }: { outcome: OpportunityOutcomeResponse }) {
  const { path, durations, agentCosts, interventions, expectedMargin } = outcome;
  const closedLabel = path.closed ? closedStageLabel(path.closed.stage) : null;
  const lines = interventionLines(interventions);
  return (
    <div className="report-text">
      <p className="card-note">
        Il consuntivo si calcola a ogni lettura dai dati registrati e non si salva. {NOT_REVENUE_NOTE}
      </p>

      <h3 className="report-subtitle">Percorso</h3>
      <DataList
        items={[
          { label: 'Arrivo del lead', value: path.leadArrivedAt ? formatDateTime(path.leadArrivedAt) : 'Nessun lead' },
          { label: 'Trattativa aperta', value: formatDateTime(path.opportunityCreatedAt) },
          { label: 'Prima qualificazione (CMO)', value: reportMark(path.firstQualification) },
          { label: 'Prima bozza d’offerta (CMO)', value: reportMark(path.firstDraft) },
          { label: 'Prima stima (CTO)', value: reportMark(path.firstEstimate) },
          { label: 'Primo parere (CFO)', value: reportMark(path.firstReview) },
          { label: 'Prima valutazione (CEO)', value: reportMark(path.firstAssessment) },
          ...path.versions.map((version) => ({
            label: `Versione v${version.version}`,
            value: (
              <>
                creata il {formatDateTime(version.createdAt)}
                {version.sentAt ? `, inviata il ${formatDateTime(version.sentAt)}` : ''} ·{' '}
                <Pill tone={PROPOSAL_STATUS[version.status].tone}>{PROPOSAL_STATUS[version.status].label}</Pill>
              </>
            ),
          })),
          { label: 'Primo invio', value: path.firstSent ? `${formatDateTime(path.firstSent.at)} (v${path.firstSent.version})` : 'Nessuno' },
          {
            label: 'Chiusura',
            value: path.closed ? (
              <>
                {closedLabel && <Pill tone={closedLabel.tone}>{closedLabel.label}</Pill>}{' '}
                {path.closed.at ? formatDateTime(path.closed.at) : 'data di chiusura non registrata (chiusa prima che il sistema la tenesse)'}
              </>
            ) : (
              'Ancora aperta'
            ),
          },
        ]}
      />

      <h3 className="report-subtitle">Tempi</h3>
      <DataList
        items={[
          { label: 'Qualificazione del lead', value: durationText(durations.qualification) },
          {
            label: durations.toFirstSend.from === 'lead' ? 'Dall’arrivo del lead al primo invio' : 'Dall’apertura al primo invio',
            value: durationText(durations.toFirstSend),
          },
          { label: 'Dal primo invio alla chiusura', value: durationText(durations.sendToClose) },
        ]}
      />

      <h3 className="report-subtitle">Costo degli agenti</h3>
      {agentCosts.tasks.length === 0 ? (
        <p className="card-note">Nessun rapporto degli agenti su questa trattativa o sul suo lead.</p>
      ) : (
        <div className="ui-table-wrap ui-card-table">
          <table className="ui-table">
            <caption className="sr-only">Costo degli agenti per compito: rapporti, chiamate, addebitato e ancora prenotato</caption>
            <thead>
              <tr>
                <th scope="col">Compito</th>
                <th scope="col" className="ui-num">
                  Rapporti
                </th>
                <th scope="col" className="ui-num">
                  Chiamate
                </th>
                <th scope="col" className="ui-num">
                  Addebitato
                </th>
                <th scope="col" className="ui-num">
                  Ancora prenotato
                </th>
              </tr>
            </thead>
            <tbody>
              {agentCosts.tasks.map((row) => (
                <tr key={row.taskKey}>
                  <td data-label="Compito">{outcomeTaskLabel(row.taskKey)}</td>
                  <td data-label="Rapporti" className="ui-num">{row.reports}</td>
                  <td data-label="Chiamate" className="ui-num">{row.calls}</td>
                  <td data-label="Addebitato" className="ui-num">
                    <span className="ui-cell-stack">
                      <span>{agentCostText(row.chargedEur)}</span>
                      {interruptedCallsText(row) && <span className="ui-cell-detail">{interruptedCallsText(row)}</span>}
                    </span>
                  </td>
                  <td data-label="Ancora prenotato" className="ui-num">{agentCostText(row.reservedEur)}</td>
                </tr>
              ))}
              <tr>
                <td data-label="Compito">
                  <strong>Totale</strong>
                </td>
                <td data-label="Rapporti" className="ui-num">{agentCosts.total.reports}</td>
                <td data-label="Chiamate" className="ui-num">{agentCosts.total.calls}</td>
                <td data-label="Addebitato" className="ui-num">
                  <span className="ui-cell-stack">
                    <strong>{agentCostText(agentCosts.total.chargedEur)}</strong>
                    {interruptedCallsText(agentCosts.total) && <span className="ui-cell-detail">{interruptedCallsText(agentCosts.total)}</span>}
                  </span>
                </td>
                <td data-label="Ancora prenotato" className="ui-num">{agentCostText(agentCosts.total.reservedEur)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="card-note">
        {agentCosts.tasks.length > 0 && `In tutto ${costCountsText(agentCosts.total)}. `}
        Addebitato: le chiamate ai modelli già chiuse; ancora prenotato: quelle non ancora chiuse. Una chiamata interrotta (il lavoro si è
        fermato mentre era in corso) è chiusa dal sistema senza ripeterla e le si addebita tutta la prenotazione. Lo smistamento della
        posta e i confronti tra modelli non sono contati.
      </p>

      <h3 className="report-subtitle">Interventi del proprietario</h3>
      <p>
        {interventions.total === 0 ? 'Nessun intervento registrato.' : `${interventions.total} in tutto: ${lines.join(', ')}.`}
      </p>

      <h3 className="report-subtitle">Margine</h3>
      <DataList
        items={[
          {
            label: 'Previsto',
            value: (
              <>
                {expectedMargin.version && `v${expectedMargin.version.version}, l’ultima inviata: `}
                {expectedMarginText(expectedMargin)} · <Link href="#stima-cto">vedi il margine per versione</Link>
              </>
            ),
          },
          { label: 'Effettivo', value: ACTUAL_MARGIN_NOTE },
        ]}
      />
      <p className="card-note">{outcome.basis.text}</p>
      <p className="card-note">Calcolato il {formatDateTime(outcome.computedAt)}.</p>
    </div>
  );
}

/** Indicatori dell'anno, con il valore o il motivo in parole. */
export function OutcomeIndicatorsView({ summary }: { summary: OpportunityOutcomeSummaryResponse }) {
  const { indicators, minSample } = summary;
  const withoutDate = closedWithoutDateText(summary.closedWithoutDate);
  const cost = indicators.costPerWon;
  return (
    <div className="report-text">
      <p className="card-note">
        Trattative chiuse nel {summary.year} secondo la data di chiusura (fuso di Roma): {summary.closed} in tutto, {summary.won} vinte e{' '}
        {summary.lost} perse.
      </p>
      {withoutDate && <Notice tone="info">{withoutDate}</Notice>}
      <DataList
        items={[
          { label: 'Conversione (vinte sulle chiuse)', value: indicatorText(indicators.conversion, percentText, minSample) },
          {
            label: 'Costo degli agenti per offerta accettata',
            value: (
              <>
                {indicatorText(cost, agentCostText, minSample)}
                <span className="ui-item-detail ui-cell-detail">
                  Addebitato nell’anno {agentCostText(cost.chargedEur)}; ancora prenotato {agentCostText(cost.reservedEur)}
                  {cost.reservedPerWon !== null && ` (${agentCostText(cost.reservedPerWon)} per offerta accettata, a parte)`}.
                </span>
              </>
            ),
          },
          {
            label: 'Tempo medio di qualificazione',
            value:
              indicators.qualificationTime.value !== null && indicators.qualificationTime.days !== null
                ? `${hoursText(indicators.qualificationTime.value)} (${countText(indicators.qualificationTime.days)} giorni)`
                : indicatorText(indicators.qualificationTime, hoursText, minSample),
          },
          { label: 'Interventi medi per trattativa', value: indicatorText(indicators.interventions, countText, minSample) },
          {
            label: 'Margine previsto medio delle vinte',
            value:
              indicators.wonMarginMin.value !== null && indicators.wonMarginMax.value !== null
                ? `da ${percentText(indicators.wonMarginMin.value)} nel caso peggiore a ${percentText(indicators.wonMarginMax.value)} nel migliore`
                : indicatorText(indicators.wonMarginMin, percentText, minSample),
          },
          { label: 'Margine effettivo', value: ACTUAL_MARGIN_NOTE },
        ]}
      />
      <p className="card-note">{minSampleNote(minSample)}</p>
      <p className="card-note">{NOT_REVENUE_NOTE}</p>
    </div>
  );
}

/** Elenco delle trattative contate (la pagina mette la paginazione sotto). */
export function OutcomeItemsTable({ summary }: { summary: OpportunityOutcomeSummaryResponse }) {
  if (summary.items.length === 0) return <p className="card-note">Nessuna trattativa chiusa nel {summary.year}.</p>;
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Trattative chiuse nel {summary.year}, dalla chiusura più recente</caption>
        <thead>
          <tr>
            <th scope="col">Trattativa</th>
            <th scope="col">Esito</th>
            <th scope="col">Chiusa il</th>
            <th scope="col" className="ui-num">
              Costo degli agenti
            </th>
            <th scope="col" className="ui-num">
              Interventi
            </th>
            <th scope="col">Margine previsto</th>
          </tr>
        </thead>
        <tbody>
          {summary.items.map((item) => {
            const stage = closedStageLabel(item.stage);
            return (
              <tr key={item.opportunityId}>
                <td data-label="Trattativa" className="ui-cell-item">
                  <Link href={`/crm/trattative/${encodeURIComponent(item.opportunityId)}#consuntivo`}>{item.title}</Link>
                </td>
                <td data-label="Esito">
                  <Pill tone={stage.tone}>{stage.label}</Pill>
                </td>
                <td data-label="Chiusa il">{formatDateTime(item.closedAt)}</td>
                <td data-label="Costo degli agenti" className="ui-num">
                  {agentCostText(item.chargedEur)}
                  {item.reservedEur !== '0.0000' && <span className="ui-item-detail ui-cell-detail">più {agentCostText(item.reservedEur)} prenotati</span>}
                </td>
                <td data-label="Interventi" className="ui-num">{item.interventions}</td>
                <td data-label="Margine previsto">{item.expectedMargin.value ? expectedMarginPercentText(item.expectedMargin) : expectedMarginText(item.expectedMargin)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
