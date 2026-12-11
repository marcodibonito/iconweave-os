// Viste della catena commerciale (puntata 82), solo presentazione: anteprima dell'avvio (passi, chi li fa con quale
// modello e regione, costo massimo, ostacoli e avvisi con i rimandi), avanzamento di una catena (un passo per riga con lo
// stato in parole e il rimando al rapporto, impegnato e residuo come arrivano dall'API, motivo d'arresto con che cosa
// fare, rimando a «Prepara l'invio» per la catena pronta) e storia. Le usano la scheda della trattativa e l'anteprima
// dello stile con dati dimostrativi. Nessun testo dei modelli passa di qui: solo codici, stati e numeri dell'API.
import {
  COMMERCIAL_CHAIN_PROPOSAL_STEP,
  type CommercialChainEventView,
  type CommercialChainListItem,
  type CommercialChainPreviewResponse,
  type CommercialChainPreviewStep,
  type CommercialChainStepCandidate,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { outcomeExplanation, reportHref } from '../lib/agent-report-labels';
import {
  blockerReason,
  CHAIN_ANCHOR,
  CHAIN_STATUS,
  CHAIN_STEP,
  type ChainLink,
  type ChainReason,
  EVENT_KIND,
  eventCodeText,
  previewStepLines,
  QUALIFICATION_SKIP,
  readyLink,
  SENDS_NOTHING_NOTE,
  STEP_STATE,
  stepTitle,
  stopReason,
  VALIDITY_NOTE,
  warningReason,
} from '../lib/commercial-chain-labels';
import { formatDateTime } from '../lib/format';
import { eurText } from '../lib/model-budget-labels';
import { denyText, REGION_TEXT, ROUTE_TEXT } from '../lib/model-labels';
import { StartChainForm } from './commercial-chain-forms';
import type { ServerFormAction } from './form';
import { ButtonLink, DataList, Notice, Pill } from './ui';

function Links({ links }: { links: readonly ChainLink[] }) {
  if (links.length === 0) return null;
  return (
    <>
      {' '}
      {links.map((link, index) => (
        <span key={link.href}>
          {index > 0 && ' · '}
          <Link href={link.href}>{link.label}</Link>
        </span>
      ))}
    </>
  );
}

function ReasonNotice({ reason, tone }: { reason: ChainReason; tone: 'error' | 'info' }) {
  return (
    <Notice tone={tone}>
      <strong>{reason.title}.</strong> {reason.text} {reason.todo}
      <Links links={reason.links} />
    </Notice>
  );
}

const candidateText = (candidate: CommercialChainStepCandidate): string =>
  `${candidate.role === 'primary' ? 'Principale' : 'Riserva'}: ${candidate.modelId} (${ROUTE_TEXT[candidate.route]}, ${REGION_TEXT[candidate.region]})${
    candidate.forced ? ', con forzatura' : ''
  } · al più ${eurText(candidate.maxCostEur)}`;

function PreviewStepRow({ step, index }: { step: CommercialChainPreviewStep; index: number }) {
  const code = step.step === COMMERCIAL_CHAIN_PROPOSAL_STEP;
  return (
    <tr>
      <td data-label="Passo" className="ui-cell-item">
        <span className="ui-cell-stack">
          <span>
            {index + 1}. {CHAIN_STEP[step.step].title}
          </span>
          <span className="ui-cell-detail">{code ? 'La scrive il sistema dalle voci del listino, senza modello' : CHAIN_STEP[step.step].who}</span>
        </span>
      </td>
      <td data-label="Modello e regione">
        {code ? (
          '—'
        ) : step.candidates.length === 0 ? (
          <span>Nessun modello ammesso{step.denyCode ? `: ${denyText(step.denyCode)}` : ''}</span>
        ) : (
          <span className="ui-cell-stack">
            {step.candidates.map((candidate) => (
              <span key={`${candidate.role}-${candidate.entryId}`}>{candidateText(candidate)}</span>
            ))}
            {step.allowed === false && step.denyCode && <span className="ui-cell-detail">Adesso non partirebbe: {denyText(step.denyCode)}</span>}
          </span>
        )}
      </td>
      <td data-label="Costo massimo" className="ui-num">
        {code ? 'Nessun costo' : step.maxCostEur === null ? 'Non calcolabile' : eurText(step.maxCostEur)}
      </td>
    </tr>
  );
}

/** Anteprima dell'avvio: passi, costi, ostacoli e avvisi; il modulo solo se la catena può partire. */
export function ChainPreviewView({
  preview,
  opportunityId,
  action,
}: {
  preview: CommercialChainPreviewResponse;
  opportunityId: string;
  action: ServerFormAction;
}) {
  return (
    <>
      <div className="ui-table-wrap ui-card-table">
        <table className="ui-table">
          <caption className="sr-only">Passi che partirebbero, con il modello, la regione e il costo massimo di ciascuno</caption>
          <thead>
            <tr>
              <th scope="col">Passo</th>
              <th scope="col">Modello e regione</th>
              <th scope="col" className="ui-num">
                Costo massimo
              </th>
            </tr>
          </thead>
          <tbody>
            {preview.steps.map((step, index) => (
              <PreviewStepRow key={step.step} step={step} index={index} />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" data-label="Passo" className="ui-cell-item">
                In tutto
              </th>
              <td data-label="Modello e regione">—</td>
              <td data-label="Costo massimo" className="ui-num">
                {preview.maxCostEur === null ? 'Non calcolabile' : eurText(preview.maxCostEur)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {preview.qualificationSkipped && <p className="card-note">{QUALIFICATION_SKIP[preview.qualificationSkipped]}</p>}
      {preview.budget.configured && (
        <p className="card-note">
          Residuo del tetto di spesa dei modelli: {eurText(preview.budget.monthRemainingEur)} nel mese, {eurText(preview.budget.dayRemainingEur)} oggi. Il
          costo massimo è il caso peggiore (ogni chiamata al massimo dei token, anche la riserva): di solito si spende meno.
        </p>
      )}
      {preview.blockers.map((code) => (
        <ReasonNotice key={code} reason={blockerReason(code, preview)} tone="error" />
      ))}
      {preview.warnings.map((code) => (
        <ReasonNotice key={code} reason={warningReason(code)} tone="info" />
      ))}
      <p className="card-note">{SENDS_NOTHING_NOTE}</p>
      {preview.canStart && preview.maxCostEur !== null ? (
        <StartChainForm action={action} opportunityId={opportunityId} stepLines={previewStepLines(preview.steps)} maxCostEur={preview.maxCostEur} />
      ) : (
        <p className="card-note">«Prepara l’offerta per il consenso» resta spento finché c’è un ostacolo: i rimandi qui sopra dicono dove risolverlo.</p>
      )}
    </>
  );
}

function StepCost({ maxCostEur, chargedEur, reservedEur }: { maxCostEur: string | null; chargedEur: string; reservedEur: string }) {
  return (
    <span className="ui-cell-stack">
      <span>{eurText(chargedEur)} addebitati</span>
      {reservedEur !== '0.0000' && <span className="ui-cell-detail">{eurText(reservedEur)} ancora prenotati</span>}
      {maxCostEur !== null && <span className="ui-cell-detail">al più {eurText(maxCostEur)}</span>}
    </span>
  );
}

/** Avanzamento di una catena: passi, soldi, motivo d'arresto o rimando all'invio. `cancel` solo se è in corso. */
export function ChainProgressView({ chain, cancel, events }: { chain: CommercialChainListItem; cancel?: ReactNode; events?: readonly CommercialChainEventView[] }) {
  const status = CHAIN_STATUS[chain.status];
  const stop = stopReason(chain);
  const ready = readyLink(chain);
  return (
    <div className="chain-progress" id={chain.status === 'running' ? `${CHAIN_ANCHOR}-in-corso` : undefined}>
      <p className="report-level">
        <Pill tone={status.tone}>{status.label}</Pill> <span className="ui-item-detail">avviata il {formatDateTime(chain.startedAt)}</span>
        {chain.finishedAt && <span className="ui-item-detail"> · finita il {formatDateTime(chain.finishedAt)}</span>}
      </p>
      <p className="card-note">{status.text}</p>
      <div className="ui-table-wrap ui-card-table">
        <table className="ui-table">
          <caption className="sr-only">Passi della catena con lo stato e il costo di ciascuno</caption>
          <thead>
            <tr>
              <th scope="col">Passo</th>
              <th scope="col">Stato</th>
              <th scope="col">Costo</th>
              <th scope="col">Rapporto</th>
            </tr>
          </thead>
          <tbody>
            {chain.steps.map((step) => {
              const state = STEP_STATE[step.state];
              const isVersion = step.step === COMMERCIAL_CHAIN_PROPOSAL_STEP;
              return (
                <tr key={step.step}>
                  <td data-label="Passo" className="ui-cell-item">
                    <span className="ui-cell-stack">
                      <span>{CHAIN_STEP[step.step].title}</span>
                      <span className="ui-cell-detail">{CHAIN_STEP[step.step].who}</span>
                    </span>
                  </td>
                  <td data-label="Stato">
                    <span className="ui-cell-stack">
                      <Pill tone={state.tone}>{state.label}</Pill>
                      {step.checksPassed === false && <span className="ui-cell-detail">Controlli non superati</span>}
                      {step.outcomeCode && <span className="ui-cell-detail">{outcomeExplanation(step.outcomeCode, null, step.step)?.title}</span>}
                    </span>
                  </td>
                  <td data-label="Costo">{isVersion ? 'Nessun costo' : <StepCost maxCostEur={step.maxCostEur} chargedEur={step.chargedEur} reservedEur={step.reservedEur} />}</td>
                  <td data-label="Rapporto">
                    {isVersion ? (
                      chain.proposalId !== null && chain.proposalVersion !== null ? (
                        <Link href={`/crm/trattative/${encodeURIComponent(chain.opportunityId)}#offerta-${chain.proposalId}`}>Versione {chain.proposalVersion}</Link>
                      ) : (
                        '—'
                      )
                    ) : step.reportId ? (
                      <Link href={reportHref(step.reportId)}>Apri il rapporto</Link>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <DataList
        items={[
          { label: 'Tetto della catena', value: eurText(chain.capEur) },
          { label: 'Costo massimo all’avvio', value: eurText(chain.maxCostEur) },
          { label: 'Impegnato', value: `${eurText(chain.committedEur)} (${eurText(chain.chargedEur)} addebitati, ${eurText(chain.reservedEur)} prenotati)` },
          { label: 'Residuo del tetto', value: eurText(chain.remainingEur) },
        ]}
      />
      {stop && <ReasonNotice reason={stop} tone="error" />}
      {chain.status === 'cancelled' && chain.cancelReason && (
        <p className="card-note">
          Motivo dell’annullamento: <span className="mail-text">{chain.cancelReason}</span>
        </p>
      )}
      {ready && (
        <>
          <Notice tone="info">{VALIDITY_NOTE}</Notice>
          <div className="report-request">
            <ButtonLink href={ready.href} variant="primary">
              {ready.label}
            </ButtonLink>
          </div>
          <p className="card-note">Lì vedi l’email e il PDF esatti, scegli il destinatario e chiedi il consenso: solo allora qualcosa può partire.</p>
        </>
      )}
      {cancel}
      {events && events.length > 0 && (
        <details className="approval-raw">
          <summary>Storia della catena</summary>
          <ul className="report-suggestions">
            {events.map((event, index) => (
              <li key={`${event.kind}-${event.at}-${index}`}>
                {formatDateTime(event.at)} · {EVENT_KIND[event.kind]}
                {event.step && ` · ${stepTitle(event.step)}`}
                {event.code && ` · ${eventCodeText(event.code)}`}
                {event.maxCostEur && ` · al più ${eurText(event.maxCostEur)}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
