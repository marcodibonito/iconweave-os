import { DAILY_DECISION_CAP_MAX, DAILY_DECISION_CAP_MIN, type ListResponse, type PolicyResponse, type PolicyVersionResponse } from '@iconweave/contracts';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField, TextField } from '../../../components/form';
import { NoteIcon } from '../../../components/icons';
import { Card, DataList, EmptyState, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { CHANGE_KIND, dailyCapText, policyAuthor } from '../../../lib/governance-labels';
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
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ),
          },
          { label: 'Permessi in vigore', value: String(version.capabilities.length) },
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
