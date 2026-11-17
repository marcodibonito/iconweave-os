import { THEMES, type Theme, type ThemeSettingsResponse } from '@iconweave/contracts';
import { ActionForm, SubmitButton } from '../../../components/form';
import { CheckIcon } from '../../../components/icons';
import { ThemeSwatches } from '../../../components/theme';
import { ThemeEditor } from '../../../components/theme-editor';
import { ButtonLink, Card, Notice, Pill } from '../../../components/ui';
import { formatDateTime } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { getThemeSettings } from '../../../lib/theme-data';
import { colorField } from '../../../lib/theme-forms';
import { IMAGES_NOTE, LOGIN_THEME_NOTE, readThemeOutcome, THEME_DESCRIPTION, THEME_NAME, THEME_OUTCOMES } from '../../../lib/theme-labels';
import { safeThemeEntries, themeColors } from '../../../lib/theme-style';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { saveTheme } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Tema · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/tema';

export default async function ThemePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  // La stessa lettura della struttura della pagina (una sola richiesta all'API).
  const settings = await getThemeSettings();
  const outcome = readThemeOutcome(search.esito);

  return (
    <SettingsFrame
      tab="tema"
      title="Tema dell'interfaccia"
      meta={
        settings ? (
          <>
            <Pill tone="accent">In uso: {THEME_NAME[settings.theme]}</Pill>
            <span>Preferenza tua, in questa azienda</span>
          </>
        ) : undefined
      }
    >
      {outcome && <Notice tone={THEME_OUTCOMES[outcome].tone}>{THEME_OUTCOMES[outcome].text}</Notice>}
      {settings === null ? (
        <Notice tone="error">Il tema salvato non si legge adesso: vale Green. Riprova più tardi per cambiarlo.</Notice>
      ) : (
        <div className="grid">
          <Card title="Scegli il tema" className="span-12">
            <p className="card-note">
              {settings.version === 0
                ? 'Non hai mai scelto un tema: vale Green.'
                : `Versione ${settings.version}${settings.updatedAt ? `, salvata il ${formatDateTime(settings.updatedAt)}` : ''}.`}{' '}
              Green e Blue si applicano subito; il personalizzato si salva dal modulo qui sotto. {IMAGES_NOTE}{' '}
              {LOGIN_THEME_NOTE}
            </p>
            <ul className="theme-choices">
              {THEMES.map((theme) => (
                <ThemeChoice key={theme} theme={theme} settings={settings} />
              ))}
            </ul>
          </Card>

          <Card title="Personalizzato" className="span-12 theme-custom-card">
            <p className="card-note">
              Parti dai colori qui sotto (quelli salvati, o il verde se non ne hai) o da un tema, cambia ciò che vuoi e guarda
              l&apos;anteprima: il resto dell&apos;interfaccia non cambia finché non salvi. Gli avvisi di contrasto usano le stesse
              soglie dei temi predefiniti (testi almeno 4,5:1, segni e bordi almeno 3:1). {IMAGES_NOTE}
            </p>
            <div id="personalizzato-colori" className="theme-anchor">
              <ThemeEditor
                key={settings.version}
                start={themeColors('custom', settings.customColors)}
                version={settings.version}
                action={saveTheme}
              />
            </div>
          </Card>
        </div>
      )}
    </SettingsFrame>
  );
}

function ThemeChoice({ theme, settings }: { theme: Theme; settings: ThemeSettingsResponse }) {
  const inUse = settings.theme === theme;
  const colors = themeColors(theme, settings.customColors);
  const titleId = `tema-scelta-${theme}`;
  return (
    <li className={inUse ? 'theme-choice theme-choice-current' : 'theme-choice'} aria-labelledby={titleId} aria-current={inUse ? 'true' : undefined}>
      <div className="theme-choice-head">
        <h3 id={titleId} className="theme-choice-title">
          {THEME_NAME[theme]}
        </h3>
        {inUse && (
          <Pill tone="success">
            <CheckIcon size={14} /> In uso
          </Pill>
        )}
      </div>
      <p className="card-note">{THEME_DESCRIPTION[theme]}</p>
      <ThemeSwatches colors={colors} />
      {theme === 'custom' ? (
        <ButtonLink href="#personalizzato-colori" variant={inUse ? 'secondary' : 'primary'} size="sm">
          {inUse ? 'Modifica i colori' : 'Scegli i colori'}
        </ButtonLink>
      ) : inUse ? (
        <p className="theme-choice-state">Tema in uso</p>
      ) : (
        <ActionForm action={saveTheme} spec="themeSettings" label={`Usa il tema ${THEME_NAME[theme]}`}>
          <input type="hidden" name="theme" value={theme} />
          <input type="hidden" name="expectedVersion" value={settings.version} />
          {/* I colori personalizzati già salvati restano com'erano. */}
          {safeThemeEntries(settings.customColors).map(([key, value]) => (
            <input key={key} type="hidden" name={colorField(key)} value={value} />
          ))}
          <SubmitButton size="sm" pendingLabel="Applicazione…">
            Usa {THEME_NAME[theme]}
          </SubmitButton>
        </ActionForm>
      )}
    </li>
  );
}
