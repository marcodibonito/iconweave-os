import { MAIL_RESOURCE, OUTBOUND_MAIL_OPERATION, type PaymentReminderCandidatesResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { BankCoverageBanner } from '../../../components/bank-coverage';
import { DataAgeBanner } from '../../../components/data-age';
import { ClientsWithoutAddressCard, MissingAddressNotice } from '../../../components/fic-email';
import { MailIcon } from '../../../components/icons';
import { MailTabs } from '../../../components/mail';
import { PermissionLine } from '../../../components/outbound-emails';
import { ReminderPicker } from '../../../components/payment-reminders';
import { ButtonLink, Card, DataList, EmptyState, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getBankCoverage } from '../../../lib/bank-coverage-data';
import { getConnections } from '../../../lib/connection-data';
import { reminderAgeWarning } from '../../../lib/data-age-labels';
import { ficEmailOutcome } from '../../../lib/fic-email-labels';
import { countLabel, formatDate } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { readReminderPageOutcome, REMINDER_PAGE_OUTCOMES } from '../../../lib/outbound-email-labels';
import { requireOwner } from '../../../lib/session';
import { chooseFicEmail } from '../../clienti/fic-email-actions';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Solleciti di pagamento · Iconweave OS' };

const BASE = '/posta/solleciti';

export default async function RemindersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const { esito } = await searchParams;
  const outcome = readReminderPageOutcome(esito);
  const emailOutcome = ficEmailOutcome(esito);
  const [result, connections, coverage] = await Promise.all([
    apiGet<PaymentReminderCandidatesResponse>('/payment-reminders/candidates'),
    getConnections(),
    getBankCoverage(),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const header = (
    <PageHeader
      eyebrow="Giornata · posta in uscita, con il tuo consenso"
      title="Solleciti di pagamento"
      meta={
        <>
          <span>Scegli tu i clienti: per ciascuno nasce una richiesta di consenso con il testo esatto.</span>
          <MailTabs active="reminders" />
        </>
      }
      actions={<ButtonLink href="/posta/solleciti/modello">Modello del sollecito</ButtonLink>}
    />
  );
  if (result.kind === 'error') {
    return (
      <WorkPage section="posta" header={header}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const data = result.data;
  const paymentsWarning = data.dataQuality.find((item) => item.code === 'PAYMENTS_NOT_RECORDED');
  const confirmed = data.templateVersion !== null;
  const remindable = data.items.filter((item) => item.remindable).length;
  const matched = data.excluded.matchedAtBankInstallments;
  const excludedTotal = data.excluded.otherCurrencyInstallments + data.excluded.missingDocumentInstallments;

  return (
    <WorkPage section="posta" header={header}>
      {outcome && <Notice tone={REMINDER_PAGE_OUTCOMES[outcome].tone}>{REMINDER_PAGE_OUTCOMES[outcome].text}</Notice>}
      {emailOutcome && <Notice tone={emailOutcome.tone}>{emailOutcome.text}</Notice>}
      <DataAgeBanner connections={connections} area="reminders" />
      <BankCoverageBanner coverage={coverage} area="reminders" />
      {paymentsWarning && (
        <div className="em-alarm" role="alert">
          <p className="em-alarm-title">Attenzione: gli incassi non risultano registrati in Fatture in Cloud</p>
          <p>
            Questo elenco può comprendere clienti che hanno già pagato. Nessuna rata emessa risulta pagata negli ultimi 12 mesi, quindi tutte
            le rate scadute sembrano ancora da pagare. Prima di sollecitare un cliente, controlla che le sue rate siano davvero aperte.
          </p>
          <p className="card-note">{paymentsWarning.message}</p>
          <p>
            <Link href="/fatture/importazioni">Controlla le importazioni da Fatture in Cloud</Link>
          </p>
        </div>
      )}
      {data.dataQuality
        .filter((item) => item.code !== 'PAYMENTS_NOT_RECORDED')
        .map((item) => (
          <Notice key={item.code} tone="info">
            {item.message}
          </Notice>
        ))}

      <MissingAddressNotice withoutAddress={data.withoutAddress} />

      <div className="grid">
        <Card title="Prima di preparare" className="span-12">
          <DataList
            items={[
              {
                label: 'Modello del sollecito',
                value: confirmed ? (
                  <span>
                    <Pill tone="success">Confermato</Pill> versione {data.templateVersion} in uso ·{' '}
                    <Link href="/posta/solleciti/modello">rivedilo</Link>
                  </span>
                ) : (
                  <span>
                    <Pill tone="danger">Non confermato</Pill> Finché non confermi un modello non si prepara nessun sollecito:{' '}
                    <Link href="/posta/solleciti/modello">vai al modello</Link>.
                  </span>
                ),
              },
              {
                label: 'Permesso d’invio (agente cfo)',
                value: data.permission.allowed ? (
                  <span>
                    <Pill tone="success">Concesso</Pill> I solleciti partono a nome dell&apos;agente amministrativo, sempre con il tuo consenso.
                  </span>
                ) : (
                  <ul className="inv-issues">
                    <PermissionLine permission={data.permission} resource={MAIL_RESOURCE} operationType={OUTBOUND_MAIL_OPERATION} />
                  </ul>
                ),
              },
              { label: 'Oggi', value: formatDate(data.today) },
              {
                label: 'Rate escluse',
                value:
                  excludedTotal + matched === 0 ? (
                    'Nessuna'
                  ) : (
                    <span>
                      {[
                        data.excluded.otherCurrencyInstallments > 0 &&
                          `${countLabel(data.excluded.otherCurrencyInstallments, 'rata', 'rate')} in un'altra valuta (i solleciti sono solo in euro)`,
                        data.excluded.missingDocumentInstallments > 0 &&
                          `${countLabel(data.excluded.missingDocumentInstallments, 'rata', 'rate')} di documenti non più presenti in Fatture in Cloud`,
                        matched > 0 &&
                          `${countLabel(matched, 'rata già abbinata', 'rate già abbinate')} a un movimento della banca, anche solo in parte, ma ancora da pagare in Fatture in Cloud`,
                      ]
                        .filter(Boolean)
                        .join('; ')}
                      {matched > 0 && (
                        <>
                          : <Link href="/banca/riconciliazione/da-guardare">guardale nella riconciliazione</Link>
                        </>
                      )}
                    </span>
                  ),
              },
            ]}
          />
          <p className="card-note">
            Un sollecito per cliente, con tutte le sue rate emesse scadute e non pagate (note di credito escluse), all&apos;email del cliente o,
            se manca, a quella del referente principale. Il testo lo compone l&apos;API dal modello confermato: «Anteprima» lo mostra prima,
            senza creare nulla. Se prima dell&apos;invio una rata risulta pagata o viene abbinata a un movimento della banca, il sollecito
            non parte.
          </p>
        </Card>

        <ClientsWithoutAddressCard clients={data.withoutAddress.clients} action={(clientId) => chooseFicEmail.bind(null, 'clienti', clientId, 'solleciti')} />

        <Card
          title="Clienti con rate scadute"
          className="span-12"
          action={<span className="gov-count">{countLabel(remindable, 'sollecitabile', 'sollecitabili')} su {data.items.length}</span>}
        >
          {data.items.length === 0 ? (
            <EmptyState icon={<MailIcon size={26} />} title="Nessun cliente con rate scadute">
              Non risultano rate emesse scadute da sollecitare in euro.
              {matched > 0 && ' Quelle già abbinate a un movimento della banca sono contate qui sopra.'}
            </EmptyState>
          ) : (
            <ReminderPicker
              candidates={data.items}
              selectable={confirmed}
              allowSelectAll={!paymentsWarning}
              dataWarning={reminderAgeWarning(connections)}
              matchesIncomplete={data.possiblePaymentsIncomplete}
            />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
