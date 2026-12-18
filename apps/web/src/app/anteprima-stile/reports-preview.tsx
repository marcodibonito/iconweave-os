// Scheda «Rapporti» con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata all'API né a un
// modello: un briefing del mattino completato e uno che non partirebbe per la regione, un rapporto tecnico completato,
// uno negato e uno in preparazione, due qualificazioni di un lead del CMO (controlli superati e non), lo smistamento della
// posta del CMO (lotto, verifica, rapporti e celle accanto ai candidati), la bozza d'offerta del CMO (controlli superati e
// non, listino vuoto), una versione dell'offerta con righe e il suo «Prepara l'invio» (anteprima, destinatario, blocco), la
// stima del CTO (controlli superati e con errori gravi) con il margine (costo non dichiarato, sotto la soglia) e il modulo
// del costo giornaliero, il parere del CFO (rilievi gravi, controlli non superati, versione superata, margine non
// calcolato) e la sua nota in «Prepara l'invio», il rapporto della sera del CEO (controlli superati, numero inventato),
// i pareri sull'iniziativa (raccomandazione del CEO con un avviso, parere superato, errori gravi, richiesta spenta),
// con testi dichiarati come dimostrativi.
import Link from 'next/link';
import { ReportFacts, ReportModel, ReportOutcome, ReportPreflight, ReportRequestButton, ReportsTable, ReportText } from '../../components/agent-reports';
import { InternalCostForm } from '../../components/internal-cost-form';
import { MailTriageCell } from '../../components/mail-triage';
import { MailTriageBatchPanel } from '../../components/mail-triage-section';
import { OpportunityMarginView } from '../../components/opportunity-margin';
import { ProposalContent } from '../../components/proposal-content';
import { EmailAttachmentFacts, ProposalPdfPreview } from '../../components/email-attachment';
import { ProposalSendPreview } from '../../components/proposal-send';
import { ProposalSendForm } from '../../components/proposal-send-form';
import { NoReportToday, ReportSchedulePanel } from '../../components/report-schedules';
import { skippedTurnToday } from '../../lib/report-schedule-labels';
import { ReportTaskCard } from '../../components/report-task-card';
import { LatestWeeklyReviewView, WeeklyReviewMentionView } from '../../components/weekly-review';
import { weeklyReviewMention, weeklyReviewStaleText } from '../../lib/weekly-review-labels';
import { isInitiativeDossierOutput, isInitiativeOpinionOutput, isWeeklyReviewOutput, parseWeeklyReviewChecks } from '@iconweave/contracts';
import {
  DEMO_WEEKLY_BAD,
  DEMO_WEEKLY_DONE,
  DEMO_WEEKLY_FACTS,
  DEMO_WEEKLY_INITIATIVE_ID,
  DEMO_WEEKLY_PREFLIGHT_EMPTY,
} from './weekly-review-preview-data';
import { DEMO_DOSSIER_BAD, DEMO_DOSSIER_DONE, DEMO_DOSSIER_FACTS, DEMO_DOSSIER_PREFLIGHT_CLOSED } from './dossier-preview-data';
import { InitiativeDossierText } from '../../components/initiative-dossier';
import { InitiativeOpinionText } from '../../components/initiative-review';
import { opinionCardStatus, opinionJudgments, opinionStaleness } from '../../lib/initiative-review-labels';
import {
  DEMO_OPINION_CEO,
  DEMO_OPINION_CFO_BAD,
  DEMO_OPINION_CMO_STALE,
  DEMO_OPINION_FACTS,
  DEMO_OPINION_PREFLIGHT_DENIED,
} from './initiative-review-preview-data';
import { dossierStaleness } from '../../lib/initiative-dossier-labels';
import { Card, Notice, Pill } from '../../components/ui';
import { cfoCommentaryFactsFromDashboard, cfoCommentaryStaleness } from '@iconweave/contracts';
import { commentaryStalenessText } from '../../lib/cfo-commentary-labels';
import {
  DEMO_COMMENTARY_BAD,
  DEMO_COMMENTARY_DASHBOARD_LATER,
  DEMO_COMMENTARY_DONE,
  DEMO_COMMENTARY_PREFLIGHT,
  DEMO_COMMENTARY_PREFLIGHT_BUDGET,
} from './cfo-commentary-preview-data';
import { sendMarginWarning } from '../../lib/margin-labels';
import { type CatalogChoice, offerDraftUse } from '../../lib/offer-draft-labels';
import { assessmentMarginNotAvailableText, assessmentSendNote, assessmentStaleness } from '../../lib/offer-assessment-labels';
import { marginNotAvailableText, reviewSendNote, reviewStaleness } from '../../lib/offer-review-labels';
import { previewInternalCost, previewProposalSend, previewReportRequest, previewReportSchedule } from './actions';
import {
  DEMO_BRIEFING_DONE,
  DEMO_BRIEFING_FACTS,
  DEMO_BRIEFING_OUTPUT,
  DEMO_BRIEFING_PREFLIGHT_DENIED,
  DEMO_EVENING_BAD,
  DEMO_EVENING_DONE,
  DEMO_EVENING_FACTS,
  DEMO_ESTIMATE_BAD,
  DEMO_ESTIMATE_DONE,
  DEMO_ESTIMATE_PREFLIGHT,
  DEMO_MARGIN_SUPERSEDED,
  DEMO_ASSESSMENT_BAD,
  DEMO_ASSESSMENT_PREFLIGHT,
  DEMO_ASSESSMENT_PREFLIGHT_BLOCKED,
  DEMO_ASSESSMENT_READY,
  DEMO_REVIEW_BAD,
  DEMO_REVIEW_DONE,
  DEMO_REVIEW_PREFLIGHT,
  DEMO_REVIEW_PREFLIGHT_BLOCKED,
  DEMO_LEAD_BAD,
  DEMO_LEAD_DONE,
  DEMO_LEAD_PREFLIGHT,
  DEMO_MAIL_BAD,
  DEMO_MAIL_BATCH,
  DEMO_MAIL_BATCH_BLOCKED,
  DEMO_MAIL_DONE,
  DEMO_MAIL_PREFLIGHT,
  DEMO_MAIL_TRIAGES,
  DEMO_MARGIN_BELOW,
  DEMO_MARGIN_KINDS,
  DEMO_MARGIN_NO_COST,
  DEMO_OFFER_BAD,
  DEMO_OFFER_DONE,
  DEMO_OFFER_PREFLIGHT,
  DEMO_OFFER_PREFLIGHT_EMPTY,
  DEMO_PROPOSAL,
  DEMO_PROPOSAL_PRODUCTS,
  DEMO_EMAIL_ATTACHMENT,
  DEMO_PROPOSAL_EMAIL_BLOCKED,
  DEMO_PROPOSAL_EMAIL_PDF_BLOCKED,
  DEMO_PROPOSAL_EMAIL_VAT_MISSING,
  DEMO_PROPOSAL_DISCOUNT,
  DEMO_CATALOG,
  DEMO_CATALOG_KIND_MISSING,
  DEMO_OPPORTUNITY_ID,
  DEMO_PROPOSAL_EMAIL_PREVIEW,
  DEMO_PROPOSAL_RECIPIENTS,
  DEMO_REPORT_DENIED,
  DEMO_REPORT_DONE,
  DEMO_REPORT_FACTS,
  DEMO_REPORT_FACTS_V1,
  DEMO_REPORT_PREFLIGHT,
  DEMO_REPORT_PREFLIGHT_BUDGET,
  DEMO_REPORT_PREFLIGHT_PENDING,
  DEMO_REPORT_RUNNING,
  DEMO_SCHEDULE_OFF,
  DEMO_SCHEDULE_ON,
  DEMO_SCHEDULE_PREVIEW,
  DEMO_SCHEDULE_SKIPPED_OTHER,
  DEMO_SCHEDULE_SKIPPED_OWNER,
  DEMO_SCHEDULED_BRIEFING,
  DEMO_SKIPPED_HOME_NOW,
} from './reports-preview-data';

export function ReportsPreview() {
  return (
    <Card title="Rapporti degli agenti (demo)" className="span-12">
      <h3 className="model-subtitle">Briefing del mattino: non partirebbe, voce del CEO negli Stati Uniti (demo)</h3>
      <ReportPreflight preflight={DEMO_BRIEFING_PREFLIGHT_DENIED} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_BRIEFING_PREFLIGHT_DENIED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Briefing del mattino completato (demo)</h3>
      <ReportText output={DEMO_BRIEFING_OUTPUT} taskKey="ceo.briefing" />
      <h3 className="model-subtitle">Dati inviati per il briefing (demo)</h3>
      <ReportFacts input={DEMO_BRIEFING_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_BRIEFING_DONE.inputHash} taskKey="ceo.briefing" />
      <h3 className="model-subtitle">Rapporto della sera completato, controlli superati (demo)</h3>
      {DEMO_EVENING_DONE.output && <ReportText output={DEMO_EVENING_DONE.output} report={DEMO_EVENING_DONE} />}
      <h3 className="model-subtitle">Rapporto della sera con un numero inventato e un’azione affermata (demo)</h3>
      {DEMO_EVENING_BAD.output && <ReportText output={DEMO_EVENING_BAD.output} report={DEMO_EVENING_BAD} />}
      <h3 className="model-subtitle">Dati inviati per il rapporto della sera (demo)</h3>
      <ReportFacts input={DEMO_EVENING_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_EVENING_DONE.inputHash} taskKey="ceo.evening_report" />
      <WeeklyReviewPreview />
      <InitiativeDossierPreview />
      <InitiativeOpinionsPreview />
      <h3 className="model-subtitle">Prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_REPORT_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Con un rapporto in preparazione (demo: pulsante spento)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT_PENDING} />
      <h3 className="model-subtitle">Giorno al tetto di spesa (demo: il rimando porta alla pagina della spesa)</h3>
      <ReportPreflight preflight={DEMO_REPORT_PREFLIGHT_BUDGET} />
      <h3 className="model-subtitle">Pianificazione accesa, ultimo turno creato (demo)</h3>
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_ON} preflight={null} preview={null} previewError={null} action={previewReportSchedule} />
      <h3 className="model-subtitle">Cambio in anteprima, con la conferma (demo: nulla si salva)</h3>
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_ON} preflight={null} preview={DEMO_SCHEDULE_PREVIEW} previewError={null} action={previewReportSchedule} />
      <h3 className="model-subtitle">Mai pianificato, turno saltato senza tetto (demo)</h3>
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_OFF} preflight={null} preview={null} previewError={null} action={previewReportSchedule} />
      <h3 className="model-subtitle">Turno saltato per la spesa: aspettare non basta (demo)</h3>
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_SKIPPED_OWNER} preflight={DEMO_REPORT_PREFLIGHT_BUDGET} preview={null} previewError={null} action={previewReportSchedule} />
      <h3 className="model-subtitle">Turno saltato per la spesa: riparte da solo (demo)</h3>
      <ReportSchedulePanel schedule={DEMO_SCHEDULE_SKIPPED_OTHER} preflight={null} preview={null} previewError={null} action={previewReportSchedule} />
      <h3 className="model-subtitle">Nella Home: i turni di oggi sono saltati (demo)</h3>
      <div className="home-briefing-pair">
        {(['ceo.briefing', 'ceo.evening_report'] as const).map((taskKey) => (
          <section key={taskKey} className="home-briefing-part">
            <NoReportToday
              title={taskKey === 'ceo.briefing' ? 'Nessun briefing di oggi' : 'Nessun rapporto della sera di oggi'}
              text=""
              askLabel="Chiedi il rapporto"
              skipped={skippedTurnToday([DEMO_SCHEDULE_SKIPPED_OWNER, DEMO_SCHEDULE_SKIPPED_OTHER], taskKey, DEMO_SKIPPED_HOME_NOW)}
            />
          </section>
        ))}
      </div>
      <h3 className="model-subtitle">Schede dei compiti comprimibili: chiusa e aperta da sola con un rapporto in preparazione (demo)</h3>
      <div className="grid">
        <ReportTaskCard
          taskKey="cto.system_report"
          preflight={{ kind: 'ok', data: DEMO_REPORT_PREFLIGHT }}
          schedule={{ kind: 'ok', data: DEMO_SCHEDULE_OFF }}
          open={false}
          action={previewReportRequest}
        >
          <ReportSchedulePanel schedule={DEMO_SCHEDULE_OFF} preflight={DEMO_REPORT_PREFLIGHT} preview={null} previewError={null} action={previewReportSchedule} />
        </ReportTaskCard>
        <ReportTaskCard
          taskKey="cto.system_report"
          preflight={{ kind: 'ok', data: DEMO_REPORT_PREFLIGHT_PENDING }}
          schedule={{ kind: 'ok', data: { ...DEMO_SCHEDULE_ON, taskKey: 'cto.system_report' } }}
          open
          action={previewReportRequest}
        >
          <ReportSchedulePanel
            schedule={{ ...DEMO_SCHEDULE_ON, taskKey: 'cto.system_report' }}
            preflight={DEMO_REPORT_PREFLIGHT_PENDING}
            preview={null}
            previewError={null}
            action={previewReportSchedule}
          />
        </ReportTaskCard>
      </div>
      <h3 className="model-subtitle">Elenco (demo)</h3>
      <ReportsTable reports={[DEMO_REPORT_RUNNING, DEMO_SCHEDULED_BRIEFING, DEMO_BRIEFING_DONE, DEMO_REPORT_DONE, DEMO_REPORT_DENIED]} />
      <h3 className="model-subtitle">Rapporto completato (demo)</h3>
      <ReportText output={DEMO_REPORT_DONE.output ?? { summary: '-', status: 'ok', findings: [], suggestions: [] }} />
      <ReportModel report={DEMO_REPORT_DONE} />
      <h3 className="model-subtitle">Dati inviati al modello (demo)</h3>
      <ReportFacts input={DEMO_REPORT_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_REPORT_DONE.inputHash} />
      <h3 className="model-subtitle">Dati di un rapporto di prima, versione 1: richieste in coda non distinte (demo)</h3>
      <ReportFacts input={DEMO_REPORT_FACTS_V1 as unknown as Record<string, unknown>} inputHash={DEMO_REPORT_DONE.inputHash} />
      <h3 className="model-subtitle">Rapporto negato (demo)</h3>
      <ReportOutcome report={DEMO_REPORT_DENIED} />
      <h3 className="model-subtitle">Rapporto in preparazione (demo)</h3>
      <ReportOutcome report={DEMO_REPORT_RUNNING} />
      <h3 className="model-subtitle">Qualificazione di un lead del CMO: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_LEAD_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_LEAD_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Qualificazione completata, controlli superati (demo: «Usa la bozza» porta a un lead finto)</h3>
      {DEMO_LEAD_DONE.output && <ReportText output={DEMO_LEAD_DONE.output} report={DEMO_LEAD_DONE} />}
      <h3 className="model-subtitle">Qualificazione con errori gravi (demo: «Usa la bozza» spento con il motivo)</h3>
      {DEMO_LEAD_BAD.output && <ReportText output={DEMO_LEAD_BAD.output} report={DEMO_LEAD_BAD} />}
      <h3 className="model-subtitle">Dati inviati per la qualificazione (demo)</h3>
      <ReportFacts input={DEMO_LEAD_DONE.input ?? {}} inputHash={DEMO_LEAD_DONE.inputHash} taskKey="cmo.lead_qualification" />
      <h3 className="model-subtitle">Smistamento della posta del CMO: il lotto (demo: la conferma non accoda nulla)</h3>
      <MailTriageBatchPanel batch={DEMO_MAIL_BATCH} action={previewReportRequest} />
      <h3 className="model-subtitle">Lotto che non partirebbe: il CMO non ha un modello (demo)</h3>
      <MailTriageBatchPanel batch={DEMO_MAIL_BATCH_BLOCKED} action={previewReportRequest} />
      <h3 className="model-subtitle">Smistamento di un candidato: prima di partire (demo)</h3>
      <ReportPreflight preflight={DEMO_MAIL_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_MAIL_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Smistamento completato, controlli superati (demo)</h3>
      {DEMO_MAIL_DONE.output && <ReportText output={DEMO_MAIL_DONE.output} report={DEMO_MAIL_DONE} />}
      <h3 className="model-subtitle">Smistamento con errori gravi: «spam» e «accettarlo come lead», azione affermata (demo)</h3>
      {DEMO_MAIL_BAD.output && <ReportText output={DEMO_MAIL_BAD.output} report={DEMO_MAIL_BAD} />}
      <h3 className="model-subtitle">Accanto ai candidati nella posta (demo)</h3>
      <ul className="report-suggestions">
        {DEMO_MAIL_TRIAGES.map((item) => (
          <li key={item.title}>
            <span className="ui-item-detail">{item.title}</span> <MailTriageCell triage={item.triage} />
          </li>
        ))}
      </ul>
      <h3 className="model-subtitle">Dati inviati per lo smistamento (demo)</h3>
      <ReportFacts input={DEMO_MAIL_DONE.input ?? {}} inputHash={DEMO_MAIL_DONE.inputHash} taskKey="cmo.mail_triage" />
      <h3 className="model-subtitle">Bozza d’offerta del CMO: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_OFFER_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_OFFER_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Listino vuoto nella valuta della trattativa (demo: pulsante spento con il rimando)</h3>
      <ReportPreflight preflight={DEMO_OFFER_PREFLIGHT_EMPTY} />
      <h3 className="model-subtitle">Bozza completata, controlli superati (demo: «Crea la versione dalla bozza» porta a una trattativa finta)</h3>
      {DEMO_OFFER_DONE.output && <ReportText output={DEMO_OFFER_DONE.output} report={DEMO_OFFER_DONE} />}
      <h3 className="model-subtitle">Bozza con errori gravi: codice inventato, sconto e invio affermato (demo)</h3>
      {DEMO_OFFER_BAD.output && <ReportText output={DEMO_OFFER_BAD.output} report={DEMO_OFFER_BAD} />}
      <h3 className="model-subtitle">Dati inviati per la bozza (demo)</h3>
      <ReportFacts input={DEMO_OFFER_DONE.input ?? {}} inputHash={DEMO_OFFER_DONE.inputHash} taskKey="cmo.offer_draft" />
      <h3 className="model-subtitle">Versione dell’offerta con righe (demo: il testo resta testo semplice)</h3>
      <ol className="ui-versions" aria-label="Versione dimostrativa">
        <li className="ui-version ui-version-latest">
          <div className="ui-version-head">
            <span className="ui-version-number">v{DEMO_PROPOSAL.version}</span>
          </div>
          <ProposalContent proposal={DEMO_PROPOSAL} />
        </li>
      </ol>
      <h3 className="model-subtitle">Versione con lo sconto, due aliquote e un’operazione senza IVA (demo: importi dall’API, mai ricalcolati)</h3>
      <ol className="ui-versions" aria-label="Versione dimostrativa con sconto e IVA">
        <li className="ui-version">
          <div className="ui-version-head">
            <span className="ui-version-number">v{DEMO_PROPOSAL_DISCOUNT.version}</span>
          </div>
          <ProposalContent proposal={DEMO_PROPOSAL_DISCOUNT} />
        </li>
      </ol>
      <h3 className="model-subtitle">Bozza del CMO con una voce senza aliquota nel listino (demo: la bozza non si usa)</h3>
      <Notice tone="info">{draftVatMissingReason()}</Notice>
      <h3 className="model-subtitle">Versione di soli prodotti nata prima del tipo e dell’IVA: tipo e IVA da indicare (demo)</h3>
      <ol className="ui-versions" aria-label="Versione dimostrativa di soli prodotti">
        <li className="ui-version">
          <div className="ui-version-head">
            <span className="ui-version-number">v{DEMO_PROPOSAL_PRODUCTS.version}</span>
          </div>
          <ProposalContent proposal={DEMO_PROPOSAL_PRODUCTS} />
        </li>
      </ol>
      <h3 className="model-subtitle">Prepara l’invio della versione: anteprima esatta composta dal sistema (demo)</h3>
      <ProposalSendPreview preview={DEMO_PROPOSAL_EMAIL_PREVIEW} />
      <h3 className="model-subtitle">Scelta del destinatario (demo: la conferma non prepara nulla e risponde come un permesso mancante)</h3>
      <ProposalSendForm
        opportunityId={DEMO_PROPOSAL.opportunityId}
        proposalId={DEMO_PROPOSAL.id}
        version={DEMO_PROPOSAL.version}
        options={DEMO_PROPOSAL_RECIPIENTS}
        operationType="mail.message.send"
        resource="mail:casella-configurata"
        action={previewProposalSend}
      />
      <ProposalPdfPreview preview={DEMO_PROPOSAL_EMAIL_PREVIEW} previewHref="/anteprima-stile#pdf-demo" />
      <h3 className="model-subtitle">Versione non inviabile: validità passata (demo)</h3>
      <ProposalSendPreview preview={DEMO_PROPOSAL_EMAIL_BLOCKED} />
      <h3 className="model-subtitle">Prepara l’invio di una versione senza aliquota: blocco VAT_MISSING (demo)</h3>
      <ProposalSendPreview preview={DEMO_PROPOSAL_EMAIL_VAT_MISSING} />
      <h3 className="model-subtitle">PDF non generabile: carattere che il PDF non sa scrivere (demo)</h3>
      <ProposalSendPreview preview={DEMO_PROPOSAL_EMAIL_PDF_BLOCKED} />
      <ProposalPdfPreview preview={DEMO_PROPOSAL_EMAIL_PDF_BLOCKED} previewHref="/anteprima-stile#pdf-demo" />
      <h3 className="model-subtitle" id="pdf-demo">Allegato nella scheda dell’email e nella richiesta di consenso (demo: nessun file da scaricare)</h3>
      <EmailAttachmentFacts attachment={DEMO_EMAIL_ATTACHMENT} downloadHref={null} />
      <h3 className="model-subtitle">Stima del CTO: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_ESTIMATE_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_ESTIMATE_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Stima completata, controlli superati (demo)</h3>
      {DEMO_ESTIMATE_DONE.output && <ReportText output={DEMO_ESTIMATE_DONE.output} report={DEMO_ESTIMATE_DONE} />}
      <h3 className="model-subtitle">Stima con errori gravi: importo, numero inventato, giornate fuori misura, invio affermato (demo)</h3>
      {DEMO_ESTIMATE_BAD.output && <ReportText output={DEMO_ESTIMATE_BAD.output} report={DEMO_ESTIMATE_BAD} />}
      <h3 className="model-subtitle">Dati inviati per la stima (demo: nessun importo, nessun nome del cliente)</h3>
      <ReportFacts input={DEMO_ESTIMATE_DONE.input ?? {}} inputHash={DEMO_ESTIMATE_DONE.inputHash} taskKey="cto.offer_estimate" />
      <h3 className="model-subtitle">Margine con il costo giornaliero non dichiarato (demo)</h3>
      <OpportunityMarginView margin={DEMO_MARGIN_NO_COST} />
      <h3 className="model-subtitle">Margine sotto la soglia, con una stima più recente scartata per errori gravi (demo)</h3>
      <OpportunityMarginView margin={DEMO_MARGIN_BELOW} />
      <h3 className="model-subtitle">Margine e tipo delle voci: offerta mista, soli prodotti, voce da indicare, versione senza righe (demo)</h3>
      <OpportunityMarginView margin={DEMO_MARGIN_KINDS} />
      <h3 className="model-subtitle">Avviso in «Prepara l’invio» (demo: non blocca)</h3>
      {DEMO_MARGIN_KINDS.versions.slice(0, 3).map((version) => {
        const warning = sendMarginWarning(DEMO_MARGIN_KINDS, version.proposalId, DEMO_MARGIN_KINDS.cost?.marginThresholdPercent ?? null);
        return warning ? (
          <Notice key={version.proposalId} tone={warning.tone}>
            {warning.text} <Link href={warning.href}>{warning.linkLabel}</Link>
          </Notice>
        ) : null;
      })}
      <h3 className="model-subtitle">Costo giornaliero interno non dichiarato: il modulo vuoto (demo: controlla e non salva)</h3>
      <InternalCostForm cost={{ current: null, version: 0 }} action={previewInternalCost} />
      <h3 className="model-subtitle">Parere del CFO: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_REVIEW_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_REVIEW_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Parere del CFO con il margine non calcolato: pulsante spento con i rimandi (demo)</h3>
      <ReportPreflight preflight={DEMO_REVIEW_PREFLIGHT_BLOCKED} />
      <Notice tone="info">
        {marginNotAvailableText(DEMO_REVIEW_PREFLIGHT_BLOCKED.margin).text}{' '}
        {marginNotAvailableText(DEMO_REVIEW_PREFLIGHT_BLOCKED.margin).links.map((link) => (
          <Link key={link.href} href={link.href}>
            {link.label}
          </Link>
        ))}
      </Notice>
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_REVIEW_PREFLIGHT_BLOCKED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Parere completato con rilievi gravi, controlli superati (demo)</h3>
      {DEMO_REVIEW_DONE.output && <ReportText output={DEMO_REVIEW_DONE.output} report={DEMO_REVIEW_DONE} />}
      <h3 className="model-subtitle">Parere su una versione superata: avviso sopra il testo (demo)</h3>
      <Notice tone="info">
        Il parere è stato scritto su dati diversi da quelli di adesso: {reviewStaleness(DEMO_REVIEW_DONE.input, DEMO_MARGIN_SUPERSEDED).join(' ')} Puoi
        chiederne uno nuovo.
      </Notice>
      <h3 className="model-subtitle">Parere con un numero ricalcolato e un’approvazione affermata: non affidabile (demo)</h3>
      {DEMO_REVIEW_BAD.output && <ReportText output={DEMO_REVIEW_BAD.output} report={DEMO_REVIEW_BAD} />}
      <h3 className="model-subtitle">Dati inviati per il parere (demo: numeri del sistema, nessun nome del cliente)</h3>
      <ReportFacts input={DEMO_REVIEW_DONE.input ?? {}} inputHash={DEMO_REVIEW_DONE.inputHash} taskKey="cfo.offer_review" />
      <h3 className="model-subtitle">Nota del parere in «Prepara l’invio» (demo: non blocca)</h3>
      {[reviewSendNote(DEMO_REVIEW_DONE, 1), reviewSendNote(DEMO_REVIEW_DONE, 2), reviewSendNote(null, 1)].map((note, index) => (
        <Notice key={index} tone={note.tone}>
          {note.text}
        </Notice>
      ))}
      <h3 className="model-subtitle">Valutazione del CEO: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_ASSESSMENT_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_ASSESSMENT_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Valutazione del CEO con il margine non calcolato: pulsante spento con i rimandi (demo)</h3>
      <ReportPreflight preflight={DEMO_ASSESSMENT_PREFLIGHT_BLOCKED} />
      <Notice tone="info">
        {assessmentMarginNotAvailableText(DEMO_ASSESSMENT_PREFLIGHT_BLOCKED.margin).text}{' '}
        {assessmentMarginNotAvailableText(DEMO_ASSESSMENT_PREFLIGHT_BLOCKED.margin).links.map((link) => (
          <Link key={link.href} href={link.href}>
            {link.label}
          </Link>
        ))}
      </Notice>
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_ASSESSMENT_PREFLIGHT_BLOCKED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Valutazione «pronta per il consenso» con l’avviso sui rischi (demo)</h3>
      {DEMO_ASSESSMENT_READY.output && <ReportText output={DEMO_ASSESSMENT_READY.output} report={DEMO_ASSESSMENT_READY} />}
      <h3 className="model-subtitle">Valutazione su dati superati: avviso sopra il testo (demo)</h3>
      <Notice tone="info">
        La valutazione è stata scritta su dati diversi da quelli di adesso:{' '}
        {assessmentStaleness(DEMO_ASSESSMENT_READY.input, DEMO_MARGIN_SUPERSEDED, { finishedAt: '2026-11-20T11:00:00.000Z', passed: true }).join(' ')} Puoi
        chiederne una nuova.
      </Notice>
      <h3 className="model-subtitle">Valutazione con un numero ricalcolato e un’approvazione affermata: non affidabile (demo)</h3>
      {DEMO_ASSESSMENT_BAD.output && <ReportText output={DEMO_ASSESSMENT_BAD.output} report={DEMO_ASSESSMENT_BAD} />}
      <h3 className="model-subtitle">Dati inviati per la valutazione (demo: numeri del sistema, nessun nome del cliente)</h3>
      <ReportFacts input={DEMO_ASSESSMENT_READY.input ?? {}} inputHash={DEMO_ASSESSMENT_READY.inputHash} taskKey="ceo.offer_assessment" />
      <h3 className="model-subtitle">Nota della valutazione in «Prepara l’invio» e nella richiesta di consenso (demo: non blocca)</h3>
      {[
        assessmentSendNote(DEMO_ASSESSMENT_READY, 1),
        assessmentSendNote(DEMO_ASSESSMENT_READY, 1, assessmentStaleness(DEMO_ASSESSMENT_READY.input, DEMO_MARGIN_SUPERSEDED)),
        assessmentSendNote(DEMO_ASSESSMENT_BAD, 1),
        assessmentSendNote(null, 1),
      ].map((note, index) => (
        <Notice key={index} tone={note.tone}>
          {note.text}
        </Notice>
      ))}
      <h3 className="model-subtitle">Commento del CFO ai numeri del cruscotto: prima di partire (demo: la conferma non accoda nulla)</h3>
      <ReportPreflight preflight={DEMO_COMMENTARY_PREFLIGHT} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_COMMENTARY_PREFLIGHT} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Commento del CFO con il giorno al tetto di spesa: pulsante spento con il rimando (demo)</h3>
      <ReportPreflight preflight={DEMO_COMMENTARY_PREFLIGHT_BUDGET} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_COMMENTARY_PREFLIGHT_BUDGET} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Commento del CFO con i controlli superati (demo)</h3>
      {DEMO_COMMENTARY_DONE.output && <ReportText output={DEMO_COMMENTARY_DONE.output} report={DEMO_COMMENTARY_DONE} />}
      <h3 className="model-subtitle">Commento del CFO con un numero inventato e la cassa detta «saldo in banca»: non affidabile (demo)</h3>
      {DEMO_COMMENTARY_BAD.output && <ReportText output={DEMO_COMMENTARY_BAD.output} report={DEMO_COMMENTARY_BAD} />}
      <h3 className="model-subtitle">Commento del CFO superato: i numeri del cruscotto sono cambiati (demo)</h3>
      <Notice tone="info">
        {commentaryStalenessText(cfoCommentaryStaleness(DEMO_COMMENTARY_DONE.input, cfoCommentaryFactsFromDashboard(DEMO_COMMENTARY_DASHBOARD_LATER)))}
      </Notice>
      <h3 className="model-subtitle">Dati inviati per il commento del CFO (demo: numeri del cruscotto, nessun nome)</h3>
      <ReportFacts input={DEMO_COMMENTARY_DONE.input ?? {}} inputHash={DEMO_COMMENTARY_DONE.inputHash} taskKey="cfo.commentary" />
    </Card>
  );
}

/**
 * Motivo per cui la bozza completata della demo non si userebbe se la voce del gestionale non avesse l'aliquota: la regola
 * vera di «Crea la versione dalla bozza» (`offerDraftUse`) sul listino dimostrativo con l'IVA tolta al gestionale.
 */
function draftVatMissingReason(): string {
  const catalog: CatalogChoice[] = [...DEMO_CATALOG, DEMO_CATALOG_KIND_MISSING].map((item) => ({
    id: item.id,
    code: item.code,
    description: item.description,
    unit: item.unit,
    unitAmount: item.unitAmount,
    currency: item.currency,
    active: item.active,
    kind: item.kind,
    vatRate: item.code === 'WEB-GEST' ? null : item.vatRate,
    vatNature: item.vatNature,
  }));
  const use = offerDraftUse(DEMO_OFFER_DONE, DEMO_OPPORTUNITY_ID, catalog, 'EUR');
  return use.usable ? 'La bozza si userebbe (demo).' : use.reason;
}

/** Rassegna della ricerca: completata con i rischi, con errori gravi, senza iniziative, e come la vedono le iniziative. */
function WeeklyReviewPreview() {
  const now = new Date('2026-11-23T09:00:00.000Z');
  const output = DEMO_WEEKLY_DONE.output;
  const mention = output && isWeeklyReviewOutput(output) ? weeklyReviewMention(output, DEMO_WEEKLY_FACTS, DEMO_WEEKLY_INITIATIVE_ID) : null;
  return (
    <>
      <h3 className="model-subtitle">Rassegna della ricerca: non partirebbe, nessuna iniziativa da esaminare (demo)</h3>
      <ReportPreflight preflight={DEMO_WEEKLY_PREFLIGHT_EMPTY} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_WEEKLY_PREFLIGHT_EMPTY} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Rassegna della ricerca completata, con i rischi e i controlli superati (demo)</h3>
      {DEMO_WEEKLY_DONE.output && <ReportText output={DEMO_WEEKLY_DONE.output} report={DEMO_WEEKLY_DONE} />}
      <h3 className="model-subtitle">Rassegna con un numero inventato, un’azione affermata, un’iniziativa sconosciuta e un rischio taciuto (demo)</h3>
      {DEMO_WEEKLY_BAD.output && <ReportText output={DEMO_WEEKLY_BAD.output} report={DEMO_WEEKLY_BAD} />}
      <h3 className="model-subtitle">Dati inviati per la rassegna (demo)</h3>
      <ReportFacts input={DEMO_WEEKLY_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_WEEKLY_DONE.inputHash} taskKey="rnd.weekly_review" />
      <h3 className="model-subtitle">In «Iniziative»: ultima rassegna della ricerca (demo)</h3>
      <LatestWeeklyReviewView latest={{ completed: DEMO_WEEKLY_DONE, pending: null }} now={now} />
      <h3 className="model-subtitle">In «Iniziative»: nessuna rassegna ancora (demo)</h3>
      <LatestWeeklyReviewView latest={{ completed: null, pending: null }} now={now} />
      <h3 className="model-subtitle">Nella scheda dell’iniziativa, rassegna di più di 7 giorni fa (demo)</h3>
      {mention && (
        <WeeklyReviewMentionView
          mention={mention}
          checks={parseWeeklyReviewChecks(DEMO_WEEKLY_DONE.checks)}
          staleText={weeklyReviewStaleText(DEMO_WEEKLY_DONE.finishedAt, new Date('2026-12-04T09:00:00.000Z'))}
        />
      )}
    </>
  );
}

/** Dossier dell'iniziativa: completo, con errori gravi, superato, e spento su un'iniziativa conclusa. */
function InitiativeDossierPreview() {
  const done = DEMO_DOSSIER_DONE.output;
  const bad = DEMO_DOSSIER_BAD.output;
  const stale = dossierStaleness(DEMO_DOSSIER_FACTS, { version: 4, journalTotal: 5, lastEntryAt: '2026-11-23T10:00:00.000Z' });
  return (
    <>
      <h3 className="model-subtitle">Dossier dell’iniziativa: non partirebbe, l’iniziativa è conclusa (demo)</h3>
      <ReportPreflight preflight={DEMO_DOSSIER_PREFLIGHT_CLOSED} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_DOSSIER_PREFLIGHT_CLOSED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Dossier completo, con le fonti, le alternative e i controlli superati (demo)</h3>
      {done && isInitiativeDossierOutput(done) && (
        <InitiativeDossierText output={done} checks={DEMO_DOSSIER_DONE.checks} input={DEMO_DOSSIER_DONE.input} onInitiativePage />
      )}
      <h3 className="model-subtitle">Dossier superato: l’iniziativa e il diario sono cambiati (demo)</h3>
      <Notice tone="info">Il dossier è stato scritto su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne uno nuovo.</Notice>
      <h3 className="model-subtitle">Dossier con un numero inventato, un importo, un’azione affermata, una fonte sconosciuta e un fatto su un’ipotesi (demo)</h3>
      {bad && <ReportText output={bad} report={DEMO_DOSSIER_BAD} />}
      <h3 className="model-subtitle">Dati inviati per il dossier (demo)</h3>
      <ReportFacts input={DEMO_DOSSIER_FACTS as unknown as Record<string, unknown>} inputHash={DEMO_DOSSIER_DONE.inputHash} taskKey="rnd.initiative_dossier" />
    </>
  );
}

/** Pareri sull'iniziativa: raccomandazione del CEO con l'avviso, parere superato, parere con errori gravi, richiesta spenta. */
function InitiativeOpinionsPreview() {
  const ceo = DEMO_OPINION_CEO.output;
  const cmo = DEMO_OPINION_CMO_STALE.output;
  const cfo = DEMO_OPINION_CFO_BAD.output;
  const stale = opinionStaleness('cmo.initiative_review', DEMO_OPINION_CMO_STALE.input, DEMO_OPINION_FACTS, {
    version: 3,
    journalTotal: 3,
    lastEntryAt: '2026-11-20T15:00:00.000Z',
  });
  const staleStatus =
    cmo && isInitiativeOpinionOutput(cmo)
      ? opinionCardStatus({
          preflight: { kind: 'ok', data: { pending: null, canStart: true } },
          latest: { status: 'completed' },
          judgments: opinionJudgments(cmo),
          stale: stale.length > 0,
          checksPassed: true,
        })
      : [];
  return (
    <>
      <h3 className="model-subtitle">Parere del CTO sull’iniziativa: richiesta spenta, il modello tratta i dati negli Stati Uniti (demo)</h3>
      <ReportPreflight preflight={DEMO_OPINION_PREFLIGHT_DENIED} />
      <div className="report-request">
        <ReportRequestButton preflight={DEMO_OPINION_PREFLIGHT_DENIED} action={previewReportRequest} />
      </div>
      <h3 className="model-subtitle">Raccomandazione del CEO: procedere con un parere del CTO «non fattibile» (demo)</h3>
      {ceo && isInitiativeOpinionOutput(ceo) && (
        <InitiativeOpinionText output={ceo} checks={DEMO_OPINION_CEO.checks} input={DEMO_OPINION_CEO.input} onInitiativePage />
      )}
      <h3 className="model-subtitle">Parere del CMO superato: l’iniziativa e il diario sono cambiati (demo)</h3>
      <p className="report-level">
        {staleStatus.map((item) => (
          <Pill key={item.label} tone={item.tone}>
            {item.label}
          </Pill>
        ))}
      </p>
      <Notice tone="info">Il parere è stato scritto su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne uno nuovo.</Notice>
      {cmo && isInitiativeOpinionOutput(cmo) && (
        <InitiativeOpinionText output={cmo} checks={DEMO_OPINION_CMO_STALE.checks} input={DEMO_OPINION_CMO_STALE.input} onInitiativePage />
      )}
      <h3 className="model-subtitle">Parere del CFO con un importo, un numero inventato, un’azione affermata e una fonte sconosciuta (demo)</h3>
      {cfo && <ReportText output={cfo} report={DEMO_OPINION_CFO_BAD} />}
    </>
  );
}
