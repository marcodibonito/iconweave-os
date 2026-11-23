import type { InitiativeDetailResponse, InitiativeJournalListResponse, InitiativeNextTransition } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SelectField, SubmitButton, TextAreaField } from '../../../components/form';
import {
  InitiativeAlternatives,
  InitiativeBlockers,
  InitiativeCapsBand,
  InitiativeContent,
  InitiativeEvidenceList,
  InitiativeHistory,
  InitiativeReport,
  InitiativeRisks,
  InitiativeStatusPill,
} from '../../../components/initiatives';
import { InitiativeJournalTable, InitiativeSpendingSummary } from '../../../components/initiative-journal';
import { JournalEntryForm, ReportCostField } from '../../../components/initiative-journal-form';
import { ButtonLink, Card, Notice, PageHeader, Pagination, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { WeeklyReviewMentionView } from '../../../components/weekly-review';
import { InitiativeDossierSection } from '../../../components/initiative-dossier-section';
import { InitiativeReviewSection } from '../../../components/initiative-review-section';
import { OPINION_LIMITS_NOTE, OPINIONS_ANCHOR } from '../../../lib/initiative-review-labels';
import { DOSSIER_ANCHOR, isFinalInitiativeStatus } from '../../../lib/initiative-dossier-labels';
import { apiGet } from '../../../lib/api-data';
import {
  blockerLines,
  DECISION_OPTIONS,
  INITIATIVE_BASE,
  INITIATIVE_KIND,
  INITIATIVE_STATUS,
  initiativeHref,
  INITIATIVE_ERROR_OUTCOMES,
  initiativeOutcomeMessage,
  initiativeWarnings,
  OUTCOME_OPTIONS,
  transitionCommand,
} from '../../../lib/initiative-labels';
import { JOURNAL_ANCHOR, JOURNAL_LIST_NAMES, journalClosedText, romeToday } from '../../../lib/initiative-journal-labels';
import { apiListQuery, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { reportHref } from '../../../lib/agent-report-labels';
import { formatDateTime } from '../../../lib/format';
import { readWeeklyReviewCitation, WEEKLY_REVIEW_MENTION_LOOKBACK } from '../../../lib/weekly-review-data';
import { WEEKLY_REVIEW_REQUEST_HREF, weeklyReviewStaleText } from '../../../lib/weekly-review-labels';
import { parseWeeklyReviewChecks } from '@iconweave/contracts';
import Link from 'next/link';
import { ServiceUnavailable } from '../../service-unavailable';
import { addJournalEntry, reverseJournalEntry, transitionInitiative } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Iniziativa · Iconweave OS' };

export default async function InitiativePage({ params: route, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await route;
  const href = initiativeHref(id);
  const BASE = href;
  const query = await searchParams;
  const params = readListParams(query, [], JOURNAL_LIST_NAMES);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [result, journal, citation] = await Promise.all([
    apiGet<InitiativeDetailResponse>(`/initiatives/${encodeURIComponent(id)}`),
    apiGet<InitiativeJournalListResponse>(`/initiatives/${encodeURIComponent(id)}/journal${apiListQuery(params)}`),
    readWeeklyReviewCitation(id),
  ]);
  const now = new Date();
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const initiative = result.data;
  const outcome = initiativeOutcomeMessage(query.esito);
  const summary = journal.kind === 'ok' ? listPagination(BASE, params, journal.data.total, journal.data.items.length) : null;
  const journalOpen = journal.kind === 'ok' ? journal.data.open : initiative.journalOpen;
  const warnings = initiativeWarnings(initiative);
  const forward = initiative.allowedTransitions.find((next) => next.to !== 'CANCELLED' && next.to !== 'REJECTED');

  return (
    <WorkPage
      section="iniziative"
      header={
        <PageHeader
          eyebrow={`Iniziativa · ${INITIATIVE_KIND[initiative.kind]}`}
          title={initiative.title}
          back={{ href: INITIATIVE_BASE, label: 'Iniziative' }}
          meta={<InitiativeStatusPill status={initiative.status} />}
          actions={initiative.editable ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && (
        <Notice tone={INITIATIVE_ERROR_OUTCOMES.includes(outcome.key) ? 'error' : outcome.key === 'versione-cambiata' ? 'info' : 'success'}>{outcome.text}</Notice>
      )}
      {warnings.map((warning) => (
        <Notice key={warning} tone="error">
          {warning}
        </Notice>
      ))}
      <div className="grid">
        <Card title="Contenuto" className="span-7">
          <InitiativeContent initiative={initiative} />
        </Card>
        <Card title="Che cosa si può fare" className="span-5">
          {initiative.allowedTransitions.length === 0 ? (
            <p className="card-note">
              L’iniziativa è «{INITIATIVE_STATUS[initiative.status].label.toLowerCase()}»: è uno stato finale, non cambia più.
            </p>
          ) : (
            <>
              {forward && forward.to !== 'COMPLETED' && (
                <InitiativeBlockers blockers={forward.blockers} title={`Per «${transitionCommand(initiative.status, forward.to).label.toLowerCase()}» manca:`} />
              )}
              <div className="ui-button-row">
                {initiative.allowedTransitions.map((next) => (
                  <TransitionButton key={next.to} initiative={initiative} next={next} />
                ))}
              </div>
            </>
          )}
          <InitiativeCapsBand caps={initiative.caps} />
        </Card>
        <Card title="Evidenze" className="span-6">
          <InitiativeEvidenceList initiative={initiative} />
        </Card>
        <Card title="Alternative considerate" className="span-6">
          <InitiativeAlternatives initiative={initiative} />
        </Card>
        <Card title="Rischi" className="span-6">
          <InitiativeRisks initiative={initiative} />
        </Card>
        {initiative.status === 'COMPLETED' && (
          <Card title="Consuntivo" className="span-6">
            <InitiativeReport initiative={initiative} />
          </Card>
        )}
        <Card title="Diario" className="span-12" id={JOURNAL_ANCHOR}>
          <InitiativeSpendingSummary spending={journal.kind === 'ok' ? journal.data.spending : initiative.spending} stopRule={initiative.stopRule} />
          {journalOpen ? (
            <JournalEntryForm action={addJournalEntry.bind(null, initiative.id)} today={romeToday()} />
          ) : (
            <p className="card-note">{journalClosedText(journal.kind === 'ok' ? journal.data.status : initiative.status)}</p>
          )}
          {journal.kind === 'ok' && summary ? (
            <>
              <InitiativeJournalTable
                items={journal.data.items}
                reverseAction={journalOpen ? (entryId) => reverseJournalEntry.bind(null, initiative.id, entryId) : undefined}
              />
              <Pagination {...summary} />
            </>
          ) : (
            <Notice tone="error">Le voci del diario non sono disponibili in questo momento: ricarica la pagina tra poco.</Notice>
          )}
        </Card>
        <Card title="Che cosa ne dice la rassegna della ricerca" className="span-12" id="rassegna">
          {!citation.ok ? (
            <p className="card-note">Non riesco a leggere ora le rassegne della ricerca: riprova più tardi.</p>
          ) : citation.data === null ? (
            <p className="card-note">
              Nessuna delle ultime {WEEKLY_REVIEW_MENTION_LOOKBACK} rassegne completate cita questa iniziativa.{' '}
              <Link href={WEEKLY_REVIEW_REQUEST_HREF} className="ui-row-link">
                Chiedi una rassegna
              </Link>
            </p>
          ) : (
            <>
              <p className="card-note">
                Dalla rassegna finita il {formatDateTime(citation.data.report.finishedAt)} ({citation.data.mention.ref} nei dati inviati).{' '}
                <Link href={reportHref(citation.data.report.id)} className="ui-row-link">
                  Apri la rassegna
                </Link>
              </p>
              <WeeklyReviewMentionView
                mention={citation.data.mention}
                checks={parseWeeklyReviewChecks(citation.data.report.checks)}
                staleText={weeklyReviewStaleText(citation.data.report.finishedAt, now)}
              />
            </>
          )}
        </Card>
        <Card title="Dossier dell’R&D" className="span-12" id={DOSSIER_ANCHOR}>
          <InitiativeDossierSection initiativeId={initiative.id} version={initiative.version} open={!isFinalInitiativeStatus(initiative.status)} />
        </Card>
        <Card title="Pareri" className="span-12" id={OPINIONS_ANCHOR}>
          <p className="card-note">
            Il CMO guarda il problema e l’interesse, il CTO la fattibilità, il CFO l’investimento e la sostenibilità; il CEO legge il dossier e i
            tre pareri e raccomanda. {OPINION_LIMITS_NOTE}
          </p>
          <InitiativeReviewSection initiativeId={initiative.id} version={initiative.version} open={!isFinalInitiativeStatus(initiative.status)} />
        </Card>
        <Card title="Storia" className="span-12">
          <InitiativeHistory transitions={initiative.transitions} />
        </Card>
      </div>
    </WorkPage>
  );
}

/** Un comando del ciclo: finestra con la conferma, il motivo dove serve e il consuntivo per chiudere. */
function TransitionButton({ initiative, next }: { initiative: InitiativeDetailResponse; next: InitiativeNextTransition }) {
  const command = transitionCommand(initiative.status, next.to);
  const missing = blockerLines(next.blockers);
  return (
    <DialogButton
      label={command.label}
      variant={command.primary ? 'primary' : next.to === 'CANCELLED' || next.to === 'REJECTED' ? 'ghost' : 'secondary'}
      title={command.label}
      description={command.confirm}
    >
      <ActionForm action={transitionInitiative.bind(null, initiative.id)} spec="initiativeTransition" label={command.label}>
        <input type="hidden" name="to" value={next.to} />
        <input type="hidden" name="expectedVersion" value={String(initiative.version)} />
        {missing.length > 0 && (
          <div className="ini-band">
            <p className="card-note">
              <Pill tone="warning">Requisiti mancanti</Pill> L’API rifiuterà il passo finché manca:
            </p>
            <ul className="ui-plain-list">
              {missing.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        {next.reportRequired && (
          <div className="ui-form-grid">
            <SelectField name="report.outcome" label="Esito" required options={OUTCOME_OPTIONS} defaultValue="" placeholder="Scegli l’esito" />
            <ReportCostField spentEur={initiative.spending.spentEur} />
            <SelectField name="report.decision" label="Decisione" required options={DECISION_OPTIONS} defaultValue="" placeholder="Scegli la decisione" />
            <TextAreaField name="report.report" label="Resoconto" required rows={4} maxLength={2000} hint="Che cosa è successo, rispetto al criterio di completamento." />
          </div>
        )}
        {next.reasonRequired ? (
          <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} />
        ) : (
          <TextAreaField name="reason" label="Nota (facoltativa)" rows={2} maxLength={500} />
        )}
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}
