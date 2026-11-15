import type { PaymentReminderCandidatesResponse, ReminderTemplateResponse, ReminderTemplateVersionResponse } from '@iconweave/contracts';
import { PlainText } from '../../../../components/approvals';
import { ActionForm, FormActions, SubmitButton, TextAreaField, TextField } from '../../../../components/form';
import { MailTabs } from '../../../../components/mail';
import { PreviewPicker } from '../../../../components/payment-reminders';
import { Card, type Column, DataList, DataTable, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { BODY_COUNTER, SUBJECT_COUNTER } from '../../../../lib/outbound-email-forms';
import { readTemplateOutcome, TEMPLATE_OUTCOMES } from '../../../../lib/outbound-email-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { confirmReminderTemplate, saveReminderTemplate } from '../../invio-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modello del sollecito · Iconweave OS' };

const BASE = '/posta/solleciti/modello';

type Field = ReminderTemplateResponse['fields'][number];

export default async function ReminderTemplatePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readTemplateOutcome((await searchParams).esito);
  const [template, candidates] = await Promise.all([
    apiGet<ReminderTemplateResponse>('/mail/templates/payment-reminder'),
    apiGet<PaymentReminderCandidatesResponse>('/payment-reminders/candidates'),
  ]);
  if (template.kind === 'unreachable' || template.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const header = (
    <PageHeader
      eyebrow="Solleciti di pagamento"
      title="Modello del sollecito"
      back={{ href: '/posta/solleciti', label: 'Solleciti' }}
      meta={<MailTabs active="reminders" />}
    />
  );
  if (template.kind === 'error') {
    return (
      <WorkPage section="posta" header={header}>
        <Notice tone="error">{template.message}</Notice>
      </WorkPage>
    );
  }
  const { latest, inUse, proposedDefault, fields } = template.data;
  const latestUnconfirmed = latest !== null && latest.confirmedAt === null;
  // Il modulo parte dall'ultima versione salvata, oppure dal predefinito proposto.
  const draft = latest ?? { subject: proposedDefault.subject, body: proposedDefault.body };
  const previewClients = candidates.kind === 'ok' ? candidates.data.items.map((item) => ({ id: item.clientId, name: item.clientName })) : [];

  return (
    <WorkPage section="posta" header={header}>
      {outcome && <Notice tone={TEMPLATE_OUTCOMES[outcome].tone}>{TEMPLATE_OUTCOMES[outcome].text}</Notice>}
      {inUse === null && (
        <Notice tone="error">
          Nessun modello confermato: finché non ne confermi uno, i solleciti non si possono preparare.
          {latest === null ? ' Qui sotto il modello predefinito proposto: puoi confermarlo così com’è o cambiarlo prima.' : ''}
        </Notice>
      )}

      <div className="grid">
        <Card title="Versioni" className="span-6">
          <DataList
            items={[
              { label: 'In uso dai solleciti', value: inUse ? <VersionLine version={inUse} /> : 'Nessuna: modello non confermato' },
              {
                label: 'Ultima salvata',
                value: latest ? <VersionLine version={latest} /> : 'Nessuna: si parte dal modello predefinito proposto',
              },
            ]}
          />
          {latestUnconfirmed && inUse !== null && (
            <p className="card-note">
              L&apos;ultima versione ({latest.version}) non è ancora confermata: i solleciti usano ancora la versione {inUse.version}.
            </p>
          )}
          <ConfirmBlock latest={latest} />
        </Card>

        <Card title="Anteprima su un cliente" className="span-6">
          <p className="card-note">
            L&apos;anteprima la compone l&apos;API, con i dati di oggi del cliente scelto, e non crea nulla. Usa il modello in uso
            {inUse ? ` (versione ${inUse.version})` : ''}; se nessuno è confermato, l&apos;ultima versione salvata o il predefinito. Una versione
            salvata ma non confermata si vede in anteprima solo finché non ce n&apos;è una confermata: per provarla, confermala.
          </p>
          {candidates.kind === 'ok' ? (
            <PreviewPicker clients={previewClients} />
          ) : (
            <Notice tone="error">Elenco dei clienti non disponibile: anteprima non possibile adesso.</Notice>
          )}
        </Card>

        <Card title={latest ? `Modifica (nuova versione dopo la ${latest.version})` : 'Modifica il modello predefinito'} className="span-7">
          <p className="card-note">
            Salvare crea una nuova versione, che non è in uso finché non la confermi. I campi tra doppie graffe li sostituisce l&apos;API con i
            dati del cliente; un campo sconosciuto o una graffa spaiata si segnalano accanto al campo. Testo semplice, senza formattazione.
          </p>
          <ActionForm action={saveReminderTemplate} spec="reminderTemplateUpdate" label="Salva il modello del sollecito">
            <input type="hidden" name="expectedVersion" value={String(latest?.version ?? 0)} />
            <div className="ui-form-grid">
              <TextField name="subject" label="Oggetto" required wide defaultValue={draft.subject} counter={SUBJECT_COUNTER} autoComplete="off" />
              <TextAreaField
                name="body"
                label="Testo"
                required
                rows={18}
                defaultValue={draft.body}
                counter={BODY_COUNTER}
                monospace
                hint="Il conteggio vale per il modello; il testo finale, con i campi sostituiti, lo controlla l'API alla preparazione."
              />
            </div>
            <FormActions>
              <SubmitButton pendingLabel="Salvataggio…">Salva una nuova versione</SubmitButton>
            </FormActions>
          </ActionForm>
        </Card>

        <Card title="Campi disponibili" className="span-5">
          <FieldsTable fields={fields} />
        </Card>

        {inUse && (
          <Card title={`Testo in uso (versione ${inUse.version})`} className="span-12">
            <DataList items={[{ label: 'Oggetto', value: <PlainText value={inUse.subject} /> }]} />
            <div className="em-body em-body-mono">
              <PlainText value={inUse.body} />
            </div>
          </Card>
        )}
      </div>
    </WorkPage>
  );
}

function VersionLine({ version }: { version: ReminderTemplateVersionResponse }) {
  return (
    <span className="ui-cell-stack">
      <span>
        Versione {version.version}{' '}
        {version.confirmedAt ? <Pill tone="success">Confermata</Pill> : <Pill tone="warning">Non confermata</Pill>}
      </span>
      <span className="ui-item-detail">
        Salvata il {formatDateTime(version.createdAt)}
        {version.confirmedAt ? ` · confermata il ${formatDateTime(version.confirmedAt)}` : ''}
      </span>
    </span>
  );
}

/** «Conferma questo modello»: l'ultima versione salvata, o il predefinito proposto se non ne esiste ancora una. */
function ConfirmBlock({ latest }: { latest: ReminderTemplateVersionResponse | null }) {
  if (latest !== null && latest.confirmedAt !== null) {
    return <p className="card-note">L&apos;ultima versione è confermata ed è quella in uso. Per cambiarla, salva una nuova versione e confermala.</p>;
  }
  const what = latest === null ? 'il modello predefinito proposto' : `la versione ${latest.version}`;
  return (
    <ActionForm
      action={confirmReminderTemplate}
      spec="reminderTemplateConfirm"
      label="Conferma il modello del sollecito"
      confirm={{
        title: 'Confermi il modello?',
        message: `Da adesso i solleciti nuovi useranno ${what}, con i campi sostituiti dai dati di ciascun cliente. Ogni sollecito resta comunque una richiesta di consenso: niente parte senza la tua approvazione.`,
        confirmLabel: 'Conferma il modello',
      }}
    >
      <input type="hidden" name="expectedVersion" value={String(latest?.version ?? 0)} />
      <FormActions>
        <SubmitButton pendingLabel="Conferma…">{latest === null ? 'Conferma il modello predefinito' : `Conferma la versione ${latest.version}`}</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

function FieldsTable({ fields }: { fields: readonly Field[] }) {
  const columns: ReadonlyArray<Column<Field>> = [
    { header: 'Campo', primary: true, cell: (field) => <code className="gov-code">{field.placeholder}</code> },
    {
      header: 'Che cosa diventa',
      cell: (field) => (
        <span className="ui-cell-stack">
          <span>{field.description}</span>
          {field.multilineOnly && <span className="ui-item-detail">Solo nel testo, non nell&apos;oggetto (occupa più righe).</span>}
        </span>
      ),
    },
  ];
  return <DataTable caption="Campi del modello" rows={fields} columns={columns} rowKey={(field) => field.name} />;
}
