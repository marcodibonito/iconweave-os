// Margine di una trattativa come lo calcola l'API (`GET /opportunities/{id}/margin`): stima usata, costo giornaliero
// in vigore, costo stimato e, per ogni versione dell'offerta, il margine dal caso peggiore al migliore con la percentuale
// e il confronto con la soglia. La pagina non calcola nulla: importi e percentuali come arrivano; un margine che non si
// calcola si dice col motivo e con il rimando che lo risolve. Sotto la soglia è un avviso, non un blocco.
import type { OpportunityMarginResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { reportHref } from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import {
  INTERNAL_COST_HREF,
  MARGIN_REASON_TEXT,
  marginBasisNote,
  marginPercentText,
  marginRangeText,
  marginReasonTitle,
  marginState,
  moneyText,
  thresholdText,
} from '../lib/margin-labels';
import { daysRangeText, warningText } from '../lib/offer-estimate-labels';
import { AlertIcon } from './icons';
import { DataList, Notice, Pill } from './ui';

export function OpportunityMarginView({ margin }: { margin: OpportunityMarginResponse }) {
  const { estimate, cost, estimatedCost } = margin;
  return (
    <div className="report-text">
      {margin.reasons.map((code) => {
        const reason = MARGIN_REASON_TEXT[code];
        return (
          <Notice key={code} tone="info">
            <strong>{reason.title}.</strong> {reason.text}{' '}
            {reason.href && reason.linkLabel && <Link href={reason.href}>{reason.linkLabel}</Link>}
          </Notice>
        );
      })}
      {estimate?.newerWithErrors && (
        <Notice tone="error">
          <AlertIcon size={14} /> La stima più recente ha errori gravi nei controlli: non è usata. Il margine usa la stima del{' '}
          {formatDateTime(estimate.finishedAt)}, l’ultima senza errori.
        </Notice>
      )}
      <DataList
        items={[
          {
            label: 'Stima usata',
            value: estimate ? (
              <>
                {daysRangeText(estimate.daysMin, estimate.daysMax)} in {estimate.phases === 1 ? '1 fase' : `${estimate.phases} fasi`}, del{' '}
                {formatDateTime(estimate.finishedAt)} · <Link href={reportHref(estimate.reportId)}>apri la stima</Link>
                {estimate.warnings.length > 0 && <> · avvisi: {estimate.warnings.map(warningText).join(', ')}</>}
              </>
            ) : (
              'Nessuna'
            ),
          },
          {
            label: 'Costo giornaliero',
            value: cost ? (
              <>
                {moneyText(cost.dailyCost, cost.currency)} (versione {cost.version}), soglia di margine {thresholdText(cost.marginThresholdPercent)} ·{' '}
                <Link href={INTERNAL_COST_HREF}>cambia</Link>
              </>
            ) : (
              <>
                Non dichiarato · <Link href={INTERNAL_COST_HREF}>dichiaralo</Link>
              </>
            ),
          },
          {
            label: 'Costo stimato del lavoro',
            value: estimatedCost
              ? estimatedCost.min === estimatedCost.max
                ? moneyText(estimatedCost.min, estimatedCost.currency)
                : `da ${moneyText(estimatedCost.min, estimatedCost.currency)} a ${moneyText(estimatedCost.max, estimatedCost.currency)}`
              : 'Non calcolato',
          },
          { label: 'Calcolato il', value: formatDateTime(margin.computedAt) },
        ]}
      />
      {margin.versions.length === 0 ? (
        <p className="card-note">Nessuna versione dell’offerta: il margine si calcola sul totale di ogni versione, quando c’è.</p>
      ) : (
        <div className="ui-table-wrap ui-card-table">
        <table className="ui-table opportunity-margin">
          <caption className="sr-only">Margine di ogni versione dell’offerta, dal caso peggiore (giornate massime) al migliore (giornate minime)</caption>
          <thead>
            <tr>
              <th scope="col">Versione</th>
              <th scope="col" className="ui-num">
                Totale
              </th>
              <th scope="col" className="ui-num">
                Lavoro
              </th>
              <th scope="col" className="ui-num">
                Prodotti
              </th>
              <th scope="col">Margine</th>
              <th scope="col" className="ui-num">
                Nel caso peggiore
              </th>
              <th scope="col" className="ui-num">
                Nel caso migliore
              </th>
              <th scope="col">Rispetto alla soglia</th>
            </tr>
          </thead>
          <tbody>
            {margin.versions.map((version) => {
              const state = marginState(version);
              return (
                <tr key={version.proposalId}>
                  <td data-label="Versione">v{version.version}</td>
                  <td data-label="Totale" className="ui-num">{moneyText(version.total, version.currency)}</td>
                  <td data-label="Lavoro" className="ui-num">{partText(version.workTotal, version)}</td>
                  <td data-label="Prodotti" className="ui-num">{partText(version.productTotal, version)}</td>
                  <td data-label="Margine">
                    <span>
                      {marginRangeText(version)}
                      {marginBasisNote(version) !== null && <span className="ui-item-detail ui-cell-detail">{marginBasisNote(version)}</span>}
                      {version.itemsKindUnknown > 0 && (
                        <span className="ui-item-detail ui-cell-detail">{version.itemsKindUnknown === 1 ? '1 riga senza tipo.' : `${version.itemsKindUnknown} righe senza tipo.`}</span>
                      )}
                    </span>
                  </td>
                  <td data-label="Nel caso peggiore" className="ui-num">{marginPercentText(version.marginMinPercent)}</td>
                  <td data-label="Nel caso migliore" className="ui-num">{marginPercentText(version.marginMaxPercent)}</td>
                  <td data-label="Rispetto alla soglia">
                    <Pill tone={state.tone}>{state.label}</Pill>
                    {version.reason && version.belowThreshold === null && <span className="sr-only"> ({marginReasonTitle(version.reason)})</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
      <p className="card-note">
        Il margine è il totale delle righe di lavoro meno il costo stimato del lavoro (giornate × costo giornaliero): i prodotti già pronti non si
        sviluppano e restano fuori dal confronto. Una versione senza righe si calcola sul totale, con l’avvertenza. Il sistema lo calcola a ogni
        lettura e non lo salva; le percentuali sono sulla stessa base, con una cifra decimale. Sotto la soglia è un avviso: l’offerta la decidi tu.
      </p>
    </div>
  );
}

/** Totale del lavoro o dei prodotti: «—» senza righe o con righe senza tipo (l'API non dà totali parziali). */
function partText(amount: string | null, version: { currency: string }): string {
  return amount === null ? '—' : moneyText(amount, version.currency);
}
