import { BANK_PAYPAL_PRESET_NOTE, BANK_PAYPAL_PRESET_VERIFIED, type BankAccountResponse, type BankFileFormat, type BankImportProfilesResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BankProfileEditor } from '../../../../../components/bank-profile-editor';
import { Card, Notice, PageHeader, Pill } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { BANK_FORMAT_LABEL, BANK_PROFILE_NOTE, bankProfileHref } from '../../../../../lib/bank-labels';
import { describeProfile, detailsInReferenceWarning, intesaPresetConfig, isIntesaPreset, paypalPresetConfig, presetLanguageOf, profileFormValues } from '../../../../../lib/bank-profile-forms';
import { formatDateTime } from '../../../../../lib/format';
import type { SearchParams } from '../../../../../lib/list-params';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { previewBankStatement, saveBankImportProfile } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Profilo di lettura · Iconweave OS' };

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Esiti del salvataggio (solo valori noti). */
const OUTCOMES: Readonly<Record<string, { tone: 'success' | 'error'; text: string }>> = {
  'profilo-salvato': { tone: 'success', text: 'Profilo salvato: i prossimi file di questo formato si leggono con la nuova versione.' },
  'profilo-in-conflitto': {
    tone: 'error',
    text: 'Nel frattempo il profilo è stato cambiato: la pagina mostra adesso l’ultima versione. Controlla i campi e salva di nuovo.',
  },
};

export default async function BankImportProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const query = await searchParams;
  const format: BankFileFormat = first(query.formato) === 'xlsx' ? 'xlsx' : 'csv';
  const href = bankProfileHref(id, format);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [account, profiles] = await Promise.all([
    apiGet<BankAccountResponse>(`/bank-accounts/${encodeURIComponent(id)}`),
    apiGet<BankImportProfilesResponse>(`/bank-accounts/${encodeURIComponent(id)}/import-profiles`),
  ]);
  if (account.kind === 'not-found' || profiles.kind === 'not-found') notFound();
  if (account.kind !== 'ok' || profiles.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const state = profiles.data.profiles[format];
  const other: BankFileFormat = format === 'csv' ? 'xlsx' : 'csv';
  const otherVersion = profiles.data.profiles[other].version;
  const esito = first(query.esito);
  const outcome = esito !== undefined && Object.hasOwn(OUTCOMES, esito) ? OUTCOMES[esito] : undefined;
  // profilo proposto per il rapporto delle attività di PayPal: solo sui conti PayPal, mai salvato da solo
  const presetLanguage = account.data.kind === 'paypal' ? presetLanguageOf(first(query.proposto)) : null;
  const presetHref = (language: 'it' | 'en') => `${bankProfileHref(id, format)}&proposto=paypal-${language}`;
  // valori comuni proposti per l'estratto di Intesa Sanpaolo: solo sui conti bancari, mai salvati da soli
  const intesa = account.data.kind === 'bank' && isIntesaPreset(first(query.proposto));
  const saved = state.current?.config ?? null;
  const detailsWarning = detailsInReferenceWarning(saved);
  const initial = presetLanguage ? paypalPresetConfig(presetLanguage, format) : intesa ? intesaPresetConfig(format, saved) : saved;

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow={`Conto ${account.data.name}`}
          title={`Profilo di lettura ${BANK_FORMAT_LABEL[format]}`}
          back={{ href: `/banca/conti/${encodeURIComponent(id)}`, label: account.data.name }}
          meta={state.current ? <Pill tone="success">Versione {state.version}</Pill> : <Pill tone="neutral">Non ancora scritto</Pill>}
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Notice tone="info">{BANK_PROFILE_NOTE}</Notice>
      <p className="ui-form-note">
        Profilo {BANK_FORMAT_LABEL[other]}: {otherVersion > 0 ? `versione ${otherVersion}` : 'non ancora scritto'} ·{' '}
        <Link href={bankProfileHref(id, other)}>{otherVersion > 0 ? 'guardalo' : 'scrivilo'}</Link>
      </p>
      {account.data.kind === 'paypal' && (
        <Card title="Profilo proposto per PayPal">
          <p className="ui-form-note">
            Riempie i campi con le colonne del rapporto «Attività» di PayPal: data, ora, descrizione (tipo e causale), nome, valuta, lordo, tariffa,
            netto, saldo, codici della transazione e numero della fattura pro-forma. Il rapporto non ha la colonna dello stato. Non salva nulla: guarda
            l’anteprima con il tuo file e poi salva.
          </p>
          <p className="ui-form-note">
            <Link href={presetHref('it')} aria-current={presetLanguage === 'it' ? 'page' : undefined}>
              Rapporto in italiano
            </Link>{' '}
            ·{' '}
            <Link href={presetHref('en')} aria-current={presetLanguage === 'en' ? 'page' : undefined}>
              Rapporto in inglese
            </Link>
            {presetLanguage && (
              <>
                {' '}
                · <Link href={bankProfileHref(id, format)}>Togli la proposta</Link>
              </>
            )}
          </p>
          <Notice tone="info">{BANK_PAYPAL_PRESET_NOTE}</Notice>
          {presetLanguage && (
            <Notice tone="info">
              Campi riempiti con il profilo proposto ({presetLanguage === 'it' ? 'italiano' : 'inglese'},{' '}
              {BANK_PAYPAL_PRESET_VERIFIED[presetLanguage] ? 'intestazioni verificate su un rapporto vero' : 'intestazioni non ancora verificate su un rapporto vero'}): non ancora
              salvato.
            </Notice>
          )}
        </Card>
      )}
      {account.data.kind === 'bank' && (
        <Card title="Valori comuni per Intesa Sanpaolo">
          <p className="ui-form-note">
            Riempie le colonne con quelle dell’estratto di Intesa Sanpaolo: «Data» come data dell’operazione, «Operazione» come causale, «Dettagli» come
            dettagli dell’operazione (letti interi) e «Importo» col segno; niente riferimento né controparte. {saved
              ? 'Riga delle intestazioni, righe saltate, foglio, date e separatori restano quelli del profilo salvato.'
              : 'Senza un profilo salvato riga delle intestazioni, date e separatori sono valori di partenza comuni, da controllare nell’anteprima.'}{' '}
            Non salva nulla: guarda l’anteprima con il tuo file e poi salva.
          </p>
          <p className="ui-form-note">
            <Link href={`${bankProfileHref(id, format)}&proposto=intesa`} aria-current={intesa ? 'page' : undefined}>
              Usa i valori per Intesa Sanpaolo
            </Link>
            {intesa && (
              <>
                {' '}
                · <Link href={bankProfileHref(id, format)}>Togli la proposta</Link>
              </>
            )}
          </p>
          {intesa && <Notice tone="info">Campi riempiti con i valori comuni per Intesa Sanpaolo: non ancora salvati.</Notice>}
        </Card>
      )}
      {detailsWarning && !intesa && !presetLanguage && <Notice tone="error">{detailsWarning}</Notice>}
      <Card title={state.current ? 'Cambia il profilo' : 'Scrivi il profilo'}>
        <BankProfileEditor
          key={`${format}-${state.version}-${presetLanguage ?? (intesa ? 'intesa' : 'salvato')}`}
          format={format}
          values={profileFormValues(initial, format)}
          version={state.version}
          save={saveBankImportProfile.bind(null, id, format, state.version)}
          preview={previewBankStatement.bind(null, format)}
        />
      </Card>
      <Card title="Versioni">
        {state.history.length === 0 ? (
          <p className="ui-form-note">Nessuna versione salvata: finché manca, i file {BANK_FORMAT_LABEL[format]} di questo conto non si caricano.</p>
        ) : (
          <ol className="bank-profile-history">
            {state.history.map((item) => (
              <li key={item.id}>
                <strong>Versione {item.version}</strong> · {formatDateTime(item.createdAt)}
                {item.version === state.version && ' · in uso'}
                <br />
                <span className="bank-text">{describeProfile(item.config)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </WorkPage>
  );
}
