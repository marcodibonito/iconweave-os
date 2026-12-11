import {
  CONCURRENT_RESEARCH_CAP_MAX,
  CONCURRENT_RESEARCH_CAP_MIN,
  DAILY_DECISION_CAP_MAX,
  DAILY_DECISION_CAP_MIN,
  DAILY_INITIATIVE_CAP_MAX,
  DAILY_INITIATIVE_CAP_MIN,
  DAILY_TASK_PROPOSAL_CAP_MAX,
  DAILY_TASK_PROPOSAL_CAP_MIN,
  type ListResponse,
  type PolicyResponse,
  type PolicyVersionResponse,
} from '@iconweave/contracts';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField, TextField } from '../../../components/form';
import { NoteIcon } from '../../../components/icons';
import { Card, DataList, EmptyState, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { policyDelegationsText } from '../../../lib/delegation-labels';
import { CHANGE_KIND, dailyCapText, policyAuthor, policyChangeText, unregisteredOperationTypes } from '../../../lib/governance-labels';
import { CAPS_NOTE, CEO_GRADE_NOTE, concurrentResearchCapText, dailyInitiativeCapText } from '../../../lib/initiative-labels';
import { TASK_PROPOSAL_CAP_NOTE, taskProposalCapText } from '../../../lib/task-proposal-cap-labels';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { changePolicy } from '../actions';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Storia della policy · Iconweave OS' };

const BASE = '/impostazioni/policy';

export default async function PolicyHistoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams);
  params.q = '';
  const [result, policy] = await Promise.all([
    apiGet<ListResponse<PolicyVersionResponse>>(`/policy/versions${apiListQuery(params)}`),
    apiGet<PolicyResponse>('/policy'),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  if (policy.kind === 'unreachable' || policy.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;

  return (
    <SettingsFrame
      tab="policy"
      title="Storia della policy"
      meta={result.kind === 'ok' ? <span>{countLabel(result.data.total, 'versione', 'versioni')}</span> : undefined}
    >
      <Notice tone="info">
        La policy si scrive solo in aggiunta: ogni modifica è una versione nuova, con autore, motivazione e tipo. Un
        allentamento (concedere, riattivare, allargare) porta anche le evidenze; una restrizione (sospendere, revocare) basta che
        sia motivata.
      </Notice>
      <Card title="Tetto giornaliero delle richieste di consenso">
        {policy.kind === 'error' ? <Notice tone="error">{policy.message}</Notice> : <DailyCap policy={policy.data} />}
      </Card>
      <Card title="Tetti delle iniziative">
        {policy.kind === 'error' ? <Notice tone="error">{policy.message}</Notice> : <InitiativeCaps policy={policy.data} />}
      </Card>
      <Card title="Tetto dei compiti proposti dal CEO">
        {policy.kind === 'error' ? <Notice tone="error">{policy.message}</Notice> : <TaskProposalCap policy={policy.data} />}
      </Card>
      <Card>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<NoteIcon size={26} />} title="Nessuna versione salvata">
            La policy è alla versione 0: nessun permesso concesso. La prima concessione crea la versione 1.
          </EmptyState>
        ) : (
          <>
            <ol className="ui-versions" aria-label="Versioni della policy, dalla più recente">
              {result.data.items.map((version, index) => (
                <VersionItem key={version.version} version={version} latest={params.page === 1 && index === 0} />
              ))}
            </ol>
            <HistoryPagination data={result.data} page={params.page} params={params} />
          </>
        )}
      </Card>
    </SettingsFrame>
  );
}

/**
 * Tetto delle richieste di consenso presentate ogni giorno (regola 6: cinque decisioni ordinarie al giorno, valore
 * proposto e non approvato, applicato comunque). Si cambia con il flusso di sempre della policy: abbassarlo è una
 * restrizione, alzarlo o fissare il valore proposto è un allentamento e chiede le evidenze (lo decide il Governor).
 */
function DailyCap({ policy }: { policy: PolicyResponse }) {
  const { limits } = policy;
  return (
    <div className="ui-steps">
      <DataList
        items={[
          { label: 'In vigore', value: limits.dailyDecisionCapIsProposed ? <><Pill tone="warning">Proposto</Pill> {dailyCapText(limits)}</> : dailyCapText(limits) },
          { label: 'Che cosa fa', value: 'Le richieste oltre il tetto del giorno restano in coda, in attesa e senza scadenza, e il sistema le presenta nei giorni seguenti in ordine di arrivo. Le richieste urgenti e quelle che guardi prima tu non consumano il tetto.' },
        ]}
      />
      <div className="ui-button-row">
        <DialogButton
          label="Cambia il tetto"
          variant="secondary"
          title="Cambia il tetto giornaliero"
          description={`Da ${DAILY_DECISION_CAP_MIN} a ${DAILY_DECISION_CAP_MAX} richieste al giorno. Abbassarlo è una restrizione: basta la motivazione. Alzarlo, o fissare per la prima volta il valore proposto, allenta la policy: servono anche le evidenze.`}
        >
          <ActionForm
            action={changePolicy.bind(null, 'dailyCap')}
            spec="dailyDecisionCap"
            label="Cambia il tetto giornaliero delle richieste di consenso"
            confirm={{
              title: 'Cambi il tetto?',
              message: 'La policy passa a una versione nuova con il tetto indicato. Vale da subito per le richieste che arrivano e per quelle in coda.',
              confirmLabel: 'Cambia',
            }}
          >
            <input type="hidden" name="expectedVersion" value={String(policy.version)} />
            <TextField
              name="cap"
              label="Richieste al giorno"
              required
              inputMode="numeric"
              defaultValue={String(limits.dailyDecisionCap)}
              hint={`Un numero intero da ${DAILY_DECISION_CAP_MIN} a ${DAILY_DECISION_CAP_MAX}.`}
            />
            <TextAreaField name="reason" label="Motivazione" required rows={2} maxLength={1000} />
            <TextAreaField
              name="evidence"
              label="Evidenze"
              rows={3}
              maxLength={4000}
              hint="Obbligatorie se alzi il tetto o fissi il valore proposto: su cosa ti basi."
            />
            <FormActions>
              <SubmitButton>Cambia</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </div>
  );
}

/**
 * Tetti delle iniziative (regola 6: tre iniziative autonome al giorno, due di ricerca contemporanee; proposti e non
 * approvati, applicati comunque). Stesso flusso della policy: abbassarli è una restrizione, alzarli o fissarli per la
 * prima volta è un allentamento e chiede le evidenze (lo decide il Governor).
 */
function InitiativeCaps({ policy }: { policy: PolicyResponse }) {
  const { limits } = policy;
  return (
    <div className="ui-steps">
      <p className="card-note">
        {CAPS_NOTE} {CEO_GRADE_NOTE}
      </p>
      <section aria-label="Iniziative autonome al giorno">
        <DataList
          items={[
            {
              label: 'Iniziative autonome',
              value: limits.dailyInitiativeCapIsProposed ? <><Pill tone="warning">Proposto</Pill> {dailyInitiativeCapText(limits)}</> : dailyInitiativeCapText(limits),
            },
            { label: 'Che cosa conta', value: 'Le iniziative nate da un agente (CEO o R&D) nel giorno, fuso Europe/Rome. Quelle che scrivi tu non contano.' },
          ]}
        />
        <div className="ui-button-row">
          <CapDialog
            action="initiativeCap"
            spec="dailyInitiativeCap"
            title="Cambia il tetto delle iniziative autonome"
            label="Cambia il tetto"
            unit="Iniziative autonome al giorno"
            min={DAILY_INITIATIVE_CAP_MIN}
            max={DAILY_INITIATIVE_CAP_MAX}
            current={limits.dailyInitiativeCap}
            version={policy.version}
          />
        </div>
      </section>
      <section aria-label="Iniziative di ricerca contemporanee">
        <DataList
          items={[
            {
              label: 'Ricerca contemporanea',
              value: limits.concurrentResearchCapIsProposed ? <><Pill tone="warning">Proposto</Pill> {concurrentResearchCapText(limits)}</> : concurrentResearchCapText(limits),
            },
            { label: 'Che cosa conta', value: 'Le iniziative di ricerca autorizzate, in corso, in revisione o bloccate. Oltre il tetto l’autorizzazione è rifiutata.' },
          ]}
        />
        <div className="ui-button-row">
          <CapDialog
            action="researchCap"
            spec="concurrentResearchCap"
            title="Cambia il tetto della ricerca contemporanea"
            label="Cambia il tetto"
            unit="Iniziative di ricerca alla volta"
            min={CONCURRENT_RESEARCH_CAP_MIN}
            max={CONCURRENT_RESEARCH_CAP_MAX}
            current={limits.concurrentResearchCap}
            version={policy.version}
          />
        </div>
      </section>
    </div>
  );
}

/**
 * Tetto dei compiti proposti dal CEO al giorno (3 proposto, non approvato, applicato comunque dal codice e dal database).
 * Stesso flusso della policy: abbassarlo è una restrizione, alzarlo o fissarlo per la prima volta chiede le evidenze.
 */
function TaskProposalCap({ policy }: { policy: PolicyResponse }) {
  const { limits } = policy;
  return (
    <div className="ui-steps">
      <DataList
        items={[
          {
            label: 'In vigore',
            value: limits.dailyTaskProposalCapIsProposed ? <><Pill tone="warning">Proposto</Pill> {taskProposalCapText(limits)}</> : taskProposalCapText(limits),
          },
          { label: 'Che cosa conta', value: TASK_PROPOSAL_CAP_NOTE },
        ]}
      />
      <div className="ui-button-row">
        <CapDialog
          action="taskProposalCap"
          spec="dailyTaskProposalCap"
          title="Cambia il tetto dei compiti proposti dal CEO"
          label="Cambia il tetto"
          unit="Compiti proposti dal CEO al giorno"
          min={DAILY_TASK_PROPOSAL_CAP_MIN}
          max={DAILY_TASK_PROPOSAL_CAP_MAX}
          current={limits.dailyTaskProposalCap}
          version={policy.version}
          effect="Vale da subito per le proposte che arrivano; non cambia i compiti già proposti."
        />
      </div>
    </div>
  );
}

function CapDialog({
  action,
  spec,
  title,
  label,
  unit,
  min,
  max,
  current,
  version,
  effect = 'Vale da subito per le richieste che arrivano; non cambia le iniziative già autorizzate.',
}: {
  action: 'initiativeCap' | 'researchCap' | 'taskProposalCap';
  spec: 'dailyInitiativeCap' | 'concurrentResearchCap' | 'dailyTaskProposalCap';
  title: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  current: number;
  version: number;
  effect?: string;
}) {
  return (
    <DialogButton
      label={label}
      variant="secondary"
      title={title}
      description={`Da ${min} a ${max}. Abbassarlo è una restrizione: basta la motivazione. Alzarlo, o fissare per la prima volta il valore proposto, allenta la policy: servono anche le evidenze.`}
    >
      <ActionForm
        action={changePolicy.bind(null, action)}
        spec={spec}
        label={title}
        confirm={{
          title: 'Cambi il tetto?',
          message: `La policy passa a una versione nuova con il tetto indicato. ${effect}`,
          confirmLabel: 'Cambia',
        }}
      >
        <input type="hidden" name="expectedVersion" value={String(version)} />
        <TextField name="cap" label={unit} required inputMode="numeric" defaultValue={String(current)} hint={`Un numero intero da ${min} a ${max}.`} />
        <TextAreaField name="reason" label="Motivazione" required rows={2} maxLength={1000} />
        <TextAreaField name="evidence" label="Evidenze" rows={3} maxLength={4000} hint="Obbligatorie se alzi il tetto o fissi il valore proposto: su cosa ti basi." />
        <FormActions>
          <SubmitButton>Cambia</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

/**
 * Quanti permessi aveva la versione; quelli su operazioni non più nel registro (salvati quando esistevano) sono detti a
 * parte con il codice come testo: il Governor li ignora.
 */
function permissionsText(version: PolicyVersionResponse): string {
  const gone = unregisteredOperationTypes(version.capabilities);
  const total = String(version.capabilities.length);
  if (gone.length === 0) return total;
  const count = version.capabilities.filter((c) => gone.includes(c.operationType)).length;
  return `${total}, di cui ${count} su ${gone.length === 1 ? "un'operazione" : 'operazioni'} non più nel registro (${gone.join(', ')}): il Governor ${count === 1 ? 'lo ignora' : 'li ignora'}`;
}

function VersionItem({ version, latest }: { version: PolicyVersionResponse; latest: boolean }) {
  const kind = CHANGE_KIND[version.changeKind];
  return (
    <li className={latest ? 'ui-version ui-version-latest' : 'ui-version'}>
      <div className="ui-version-head">
        <span className="ui-version-number">Versione {version.version}</span>
        <Pill tone={kind.tone}>{kind.label}</Pill>
        {latest && <Pill tone="accent">In vigore</Pill>}
      </div>
      <DataList
        items={[
          { label: 'Data', value: formatDateTime(version.createdAt) },
          { label: 'Autore', value: policyAuthor(version) },
          { label: 'Motivazione', value: version.reason },
          { label: 'Evidenze', value: version.evidence },
          {
            label: 'Modifiche',
            value:
              version.changes.length === 0 ? null : (
                <ul className="gov-values">
                  {version.changes.map((change) => (
                    <li key={change}>{policyChangeText(change)}</li>
                  ))}
                </ul>
              ),
          },
          { label: 'Permessi in vigore', value: permissionsText(version) },
          { label: 'Deleghe in vigore', value: policyDelegationsText(version.delegations) },
        ]}
      />
    </li>
  );
}

function HistoryPagination({
  data,
  page,
  params,
}: {
  data: ListResponse<PolicyVersionResponse>;
  page: number;
  params: ReturnType<typeof readListParams>;
}) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <Pagination {...summary} />
  );
}
