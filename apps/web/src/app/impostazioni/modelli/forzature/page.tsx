import { type ListResponse, MODEL_AGENT_KEY_VALUES, MODEL_OVERRIDE_STATUSES, type ModelOverrideResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { PlainText } from '../../../../components/approvals';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../../components/form';
import { ShieldIcon } from '../../../../components/icons';
import { ModelsNav, OverrideStatusPill } from '../../../../components/models';
import { Card, DataTable, EmptyState, FilterLinks, Notice, Pagination } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { apiListQuery, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { agentText, AUTHOR_TEXT, dataClassText, entryName, OVERRIDE_STATUS, regionText, RENEW_BLOCK_TEXT } from '../../../../lib/model-labels';
import { OVERRIDE_FILTERS, OVERRIDE_OUTCOMES, readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { renewModelOverride, revokeModelOverride } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Forzature dei modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/forzature';

export default async function ModelOverridesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, OVERRIDE_FILTERS);
  params.q = '';
  const overrides = await apiGet<ListResponse<ModelOverrideResponse>>(`/models/overrides${apiListQuery(params, OVERRIDE_FILTERS)}`);
  if (overrides.kind === 'unreachable' || overrides.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(OVERRIDE_OUTCOMES, search.esito);
  const filtered = Boolean(params.filters.stato || params.filters.agente);
  // Dopo revoca o rinnovo si torna qui, con gli stessi filtri e la stessa pagina.
  const back = listHref(BASE, params);

  return (
    <SettingsFrame tab="modelli" title="Forzature della classe dei dati" back={{ href: '/impostazioni/modelli', label: 'Modelli degli agenti' }}>
      <ModelsNav active="forzature" />
      {outcome && <Notice tone={OVERRIDE_OUTCOMES[outcome].tone}>{OVERRIDE_OUTCOMES[outcome].text}</Notice>}
      <p className="gov-uncertain model-intro">
        Una forzatura ammette un modello che la classe dei dati di un compito non ammetterebbe. Vale 30 giorni per un agente, un
        compito e una voce; si revoca in ogni momento e si rinnova solo negli ultimi 7 giorni, o dopo la scadenza, con un motivo
        nuovo. Non rende lecito il trattamento: servono il DPA del fornitore e la valutazione d&apos;impatto.
      </p>
      <Card title="Forzature" className="span-12">
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !params.filters.stato },
              ...MODEL_OVERRIDE_STATUSES.map((value) => ({
                label: OVERRIDE_STATUS[value].label,
                href: listHref(BASE, params, { filters: { stato: value } }),
                active: params.filters.stato === value,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per agente"
            items={[
              { label: 'Tutti gli agenti', href: listHref(BASE, params, { filters: { agente: undefined } }), active: !params.filters.agente },
              ...MODEL_AGENT_KEY_VALUES.map((value) => ({
                label: agentText(value),
                href: listHref(BASE, params, { filters: { agente: value } }),
                active: params.filters.agente === value,
              })),
            ]}
          />
        </div>
        {overrides.kind === 'error' ? (
          <Notice tone="error">{overrides.message}</Notice>
        ) : overrides.data.items.length === 0 ? (
          <EmptyState icon={<ShieldIcon size={26} />} title={filtered ? 'Nessuna forzatura con questi filtri' : 'Nessuna forzatura'}>
            {filtered ? 'Togli i filtri per vederle tutte.' : 'Una forzatura nasce solo quando scegli «Forza» cambiando il modello di un agente.'}
          </EmptyState>
        ) : (
          <OverridesBody data={overrides.data} params={params} back={back} />
        )}
      </Card>
    </SettingsFrame>
  );
}

function OverridesBody({ data, params, back }: { data: ListResponse<ModelOverrideResponse>; params: ListParams; back: string }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable
        rows={data.items}
        rowKey={(row) => row.id}
        caption="Forzature, dalla più recente"
        rowClassName={(row) => (row.status === 'expired' ? 'gov-row-uncertain' : undefined)}
        columns={[
          {
            header: 'Stato',
            primary: true,
            cell: (row) => (
              <span className="model-candidate">
                <OverrideStatusPill status={row.status} />
                <span className="gov-when-kind">{OVERRIDE_STATUS[row.status].text}</span>
              </span>
            ),
          },
          { header: 'Agente', cell: (row) => <Link href={`/impostazioni/modelli/${row.agentKey}`}>{row.agentName}</Link> },
          {
            header: 'Compito',
            cell: (row) => (
              <span className="model-candidate">
                <span>{row.taskLabel ?? `${row.taskKey} (non più registrato)`}</span>
                <span className="gov-when-kind">Dati {dataClassText(row.dataClass)}</span>
              </span>
            ),
          },
          { header: 'Voce', cell: (row) => <Link href={`/impostazioni/modelli/catalogo/${row.entry.id}`}>{entryName(row.entry)}</Link> },
          { header: 'Motivo', cell: (row) => <PlainText value={row.reason} /> },
          {
            header: 'Chi e quando',
            cell: (row) => (
              <span className="model-candidate">
                <span>{AUTHOR_TEXT}, {formatDateTime(row.createdAt)}</span>
                <span className="gov-when-kind">Versione {row.assignmentVersion} dell&apos;assegnazione</span>
                {row.revokedAt && (
                  <span className="gov-when-kind">
                    Revocata il {formatDateTime(row.revokedAt)}
                    {row.revokeNote ? <>: <PlainText value={row.revokeNote} /></> : null}
                  </span>
                )}
              </span>
            ),
          },
          { header: 'Scadenza', cell: (row) => formatDateTime(row.expiresAt) },
          { header: 'Comandi', cell: (row) => <OverrideCommands row={row} back={back} /> },
        ]}
      />
      <Pagination {...summary} />
    </>
  );
}

function OverrideCommands({ row, back }: { row: ModelOverrideResponse; back: string }) {
  const what = `${row.agentName} · ${row.taskLabel ?? row.taskKey} · ${row.entry.label}`;
  return (
    <span className="model-commands">
      {row.revokedAt === null && (
        <DialogButton label="Revoca" title="Revoca la forzatura" description={`${what}. Da adesso le chiamate di quel compito con quella voce sono negate.`}>
          <ActionForm
            action={revokeModelOverride.bind(null, row.id)}
            spec="modelOverrideRevoke"
            label="Revoca la forzatura"
            confirm={{ title: 'Revocare la forzatura?', message: `${what}: le chiamate tornano negate subito. Per forzare di nuovo dovrai riassegnare il modello con un motivo.`, confirmLabel: 'Revoca' }}
          >
            <input type="hidden" name="back" value={back} />
            <TextAreaField name="note" label="Nota" rows={2} maxLength={500} hint="Facoltativa: finisce nell'audit." />
            <FormActions>
              <DialogCancel />
              <SubmitButton pendingLabel="Revoca…">Revoca</SubmitButton>
            </FormActions>
          </ActionForm>
        </DialogButton>
      )}
      {row.renewal.allowed ? (
        <DialogButton label="Rinnova" title="Rinnova la forzatura" description={`${what}. Il rinnovo è una forzatura nuova di 30 giorni, con un motivo nuovo.`}>
          <ActionForm
            action={renewModelOverride.bind(null, row.id)}
            spec="modelOverrideRenew"
            label="Rinnova la forzatura"
            confirm={{
              title: 'Rinnovare la forzatura?',
              message: `${row.taskLabel ?? row.taskKey} (dati ${dataClassText(row.dataClass)}) con ${row.entry.label}, regione ${regionText(row.entry.region)}: la forzatura dura altri 30 giorni, resta nell'audit con il tuo motivo e non rende lecito il trattamento (servono DPA e valutazione d'impatto).`,
              confirmLabel: 'Rinnova per 30 giorni',
              danger: true,
            }}
          >
            <input type="hidden" name="back" value={back} />
            <TextAreaField name="reason" label="Motivo nuovo" required rows={3} maxLength={2000} counter={{ maxChars: 2000 }} hint="Obbligatorio: finisce nell'audit." />
            <FormActions>
              <DialogCancel />
              <SubmitButton pendingLabel="Rinnovo…">Rinnova</SubmitButton>
            </FormActions>
          </ActionForm>
        </DialogButton>
      ) : (
        row.renewal.blockedBy && row.status !== 'revoked' && <span className="gov-when-kind">Non si rinnova: {RENEW_BLOCK_TEXT[row.renewal.blockedBy]}</span>
      )}
    </span>
  );
}
