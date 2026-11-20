import type { ServiceCatalogItemResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton } from '../../../../components/form';
import { Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { outcomeMessage } from '../../../../lib/crm-labels';
import { formatAmount, formatDay } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { vatLabel, vatLongText } from '../../../../lib/vat-labels';
import { activeConfirm, activeLabel, CATALOG_BASE, isLocked, KIND_TEXT, kindLabel, lockedNote, serviceItemHref, unitLabel } from '../../../../lib/service-catalog-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { CrmTabs } from '../../crm-tabs';
import { setServiceItemActive, updateServiceItem } from '../actions';
import { ServiceItemFields } from '../service-item-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Voce del listino · Iconweave OS' };

export default async function ServiceItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = serviceItemHref(id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ServiceCatalogItemResponse>(`/service-catalog/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const item = result.data;
  const locked = isLocked(item);
  const note = lockedNote(item);
  const confirm = activeConfirm(item);
  const status = activeLabel(item.active);
  const outcome = outcomeMessage((await searchParams).esito);

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="CRM · Listino"
          title={item.code}
          back={{ href: CATALOG_BASE, label: 'Listino' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              <CrmTabs active="listino" />
            </>
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Voce" className="span-5">
          <DataList
            items={[
              { label: 'Codice', value: item.code },
              { label: 'Descrizione', value: item.description },
              { label: 'Importo unitario', value: formatAmount(item.unitAmount, item.currency) },
              { label: 'Unità', value: unitLabel(item.unit) },
              {
                label: 'Tipo',
                value: item.kind ? (
                  `${KIND_TEXT[item.kind].label}: ${KIND_TEXT[item.kind].hint}`
                ) : (
                  <Pill tone={kindLabel(null).tone}>{kindLabel(null).label}</Pill>
                ),
              },
              {
                label: 'IVA',
                value:
                  item.vatRate === null ? (
                    <Pill tone={vatLabel(null, null).tone}>{vatLabel(null, null).label}</Pill>
                  ) : (
                    vatLongText(item.vatRate, item.vatNature)
                  ),
              },
              { label: 'Usata in', value: locked ? `${item.usedInProposalItems} ${item.usedInProposalItems === 1 ? 'riga d’offerta' : 'righe d’offerta'}` : 'nessuna offerta' },
              { label: 'Note', value: item.notes },
              { label: 'Creata il', value: formatDay(item.createdAt) },
              { label: 'Modificata il', value: formatDay(item.updatedAt) },
            ]}
          />
          <div className="ui-close-actions">
            <p className="card-note">
              {item.active
                ? 'Le voci non si cancellano: disattivata, non entra più nelle offerte nuove né nelle bozze del CMO.'
                : 'Voce non attiva: non entra nelle offerte nuove né nelle bozze del CMO.'}
            </p>
            <DialogButton label={confirm.label} variant={item.active ? 'ghost' : 'primary'} title={confirm.title} description={confirm.text}>
              <ActionForm action={setServiceItemActive.bind(null, item.id, !item.active)} label={confirm.label}>
                <FormActions>
                  <SubmitButton pendingLabel="Attendi…">{confirm.label}</SubmitButton>
                  <DialogCancel />
                </FormActions>
              </ActionForm>
            </DialogButton>
          </div>
        </Card>
        <Card title="Modifica" className="span-7">
          {note && <Notice tone="info">{note}</Notice>}
          <ActionForm action={updateServiceItem.bind(null, item.id)} spec="serviceItemUpdate" label="Modifica della voce">
            <ServiceItemFields item={item} locked={locked} />
            <FormActions>
              <SubmitButton>Salva le modifiche</SubmitButton>
            </FormActions>
          </ActionForm>
        </Card>
      </div>
    </WorkPage>
  );
}
