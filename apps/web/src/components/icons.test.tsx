import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as icons from './icons';

// Icone di Lucide (decisione del proprietario, 16/11/2026): ogni icona esportata da icons.tsx rende un solo <svg>
// decorativo, con le dimensioni in rem dalla `size` in pixel del riferimento e il tratto comune; nessun altro file
// dell'interfaccia importa `lucide-react`, così la scelta delle icone resta in un punto solo.

type Props = { size?: number; filled?: boolean; className?: string };
// Solo i componenti: la costante del tratto è l'unica esportazione che non è un'icona.
const exported = Object.entries(icons).filter(([, value]) => typeof value === 'function') as [
  string,
  ComponentType<Props>,
][];

describe('icone', () => {
  it('le icone esportate sono quelle di sempre', () => {
    expect(exported.map(([name]) => name).sort()).toEqual(
      [
        'AlertIcon', 'AttentionIcon', 'BadgeIcon', 'BalanceSheetIcon', 'BankIcon', 'BellIcon', 'CalendarIcon', 'ChartIcon', 'CheckIcon',
        'ChevronLeftIcon', 'ChevronRightIcon', 'ClientsIcon', 'ClockIcon', 'CommissionIcon', 'ContractIcon',
        'DeadlineIcon', 'EuroIcon', 'ExpenseIcon', 'FunnelIcon', 'HomeIcon', 'InfoIcon', 'InitiativeIcon', 'InvoiceIcon', 'LiveIcon', 'LogoutIcon', 'MailIcon', 'NoteIcon',
        'PauseIcon', 'PlusIcon', 'RepeatIcon', 'ReportIcon', 'SearchIcon', 'SettingsIcon', 'ShieldIcon', 'SparkIcon', 'StampIcon', 'StarIcon',
        'SupplierIcon', 'TaskIcon', 'TaxIcon', 'TeamIcon', 'UnpluggedIcon',
      ].sort(),
    );
  });

  it('il tratto comune vale 1.9 (decisione del proprietario, 16/11/2026) ed è l\'unica esportazione non icona', () => {
    expect(icons.ICON_STROKE_WIDTH).toBe(1.9);
    expect(Object.keys(icons).filter((name) => !exported.some(([icon]) => icon === name))).toEqual(['ICON_STROKE_WIDTH']);
  });

  it.each(exported)('%s: un <svg> decorativo, in rem dalla size, tratto comune e colore del testo', (_name, Icon) => {
    const html = renderToStaticMarkup(<Icon size={20} />);
    expect(html.match(/<svg\b/g)).toHaveLength(1);
    const svg = html.match(/^<svg\b[^>]*>/)?.[0] ?? '';
    expect(svg).toContain(' aria-hidden="true"');
    expect(svg).toContain(' focusable="false"');
    expect(svg).toContain(' width="1.25rem"');
    expect(svg).toContain(' height="1.25rem"');
    expect(svg).toContain(` stroke-width="${icons.ICON_STROKE_WIDTH}"`);
    expect(svg).toContain(' stroke-width="1.9"');
    expect(svg).toContain(' stroke="currentColor"');
    expect(svg).toContain(' viewBox="0 0 24 24"');
    // Nessuna dimensione in pixel residua sull'<svg> (rect e cerchi interni hanno le loro misure nel viewBox).
    expect(svg).not.toMatch(/ (width|height)="\d+"/);
  });

  it('senza size vale 22 pixel del riferimento (1.375rem); le altre proprietà arrivano all\'<svg>', () => {
    const html = renderToStaticMarkup(<icons.ChevronRightIcon className="gov-cap-arrow" />);
    expect(html).toContain('width="1.375rem"');
    expect(html).toContain('height="1.375rem"');
    expect(html).toContain('gov-cap-arrow');
  });

  it('la stella si riempie solo con filled', () => {
    expect(renderToStaticMarkup(<icons.StarIcon />)).toContain('fill="none"');
    expect(renderToStaticMarkup(<icons.StarIcon filled />)).toContain('fill="currentColor"');
  });
});

const SRC = fileURLToPath(new URL('..', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(tsx?|mjs|js)$/.test(entry.name) ? [path] : [];
  });
}

describe('inventario delle icone', () => {
  it('solo components/icons.tsx importa lucide-react', () => {
    // Questa prova nomina il pacchetto nel proprio testo: resta fuori dall'inventario.
    const importers = sources(SRC)
      .filter((path) => relative(SRC, path).split('\\').join('/') !== 'components/icons.test.tsx')
      .filter((path) => /from\s+['"]lucide-react(\/[^'"]*)?['"]|import\(\s*['"]lucide-react|require\(\s*['"]lucide-react/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path).split('\\').join('/'));
    expect(importers).toEqual(['components/icons.tsx']);
  });

  it('icons.tsx importa le icone per nome, mai l\'intero pacchetto né le icone dinamiche', () => {
    const text = readFileSync(join(SRC, 'components/icons.tsx'), 'utf8');
    const imports = text.match(/import\s[^;]*?from\s+['"]lucide-react[^'"]*['"]/g) ?? [];
    expect(imports.length).toBeGreaterThan(0);
    for (const statement of imports) {
      expect(statement).not.toContain('*');
      expect(statement).not.toMatch(/\b(DynamicIcon|icons|default)\b/);
      expect(statement).toMatch(/^import (type )?\{[^}]+\} from 'lucide-react'$/);
    }
    expect(text).not.toContain('lucide-react/dynamic');
    expect(text).not.toContain('absoluteStrokeWidth');
  });
});
