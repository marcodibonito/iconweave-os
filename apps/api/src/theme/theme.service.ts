import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_THEME,
  THEME_COLOR_KEYS,
  THEME_COLOR_PATTERN,
  THEME_VERSION_CONFLICT,
  type Theme,
  type ThemeCustomColors,
  type ThemeSettingsResponse,
  THEMES,
  type UpdateThemeSettingsRequest,
} from '@iconweave/contracts';
import { and, eq, schema } from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError } from '../common/domain-error.js';
import { iso } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { userInterfaceSettings: settings } = schema;

type SettingsRow = typeof settings.$inferSelect;

/**
 * Colori come li restituisce l'API: solo i nomi dell'elenco attuale, nel suo ordine, e solo valori `#rrggbb` minuscoli
 * (il database li impone già; qui si scarta anche un nome tolto dall'elenco dopo il salvataggio).
 */
export function toCustomColors(stored: unknown): ThemeCustomColors {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  const source = stored as Record<string, unknown>;
  const colors: ThemeCustomColors = {};
  for (const key of THEME_COLOR_KEYS) {
    if (!Object.hasOwn(source, key)) continue;
    const value = source[key];
    if (typeof value === 'string' && THEME_COLOR_PATTERN.test(value)) colors[key] = value;
  }
  return colors;
}

function toResponse(row: SettingsRow | undefined): ThemeSettingsResponse {
  if (!row) return { theme: DEFAULT_THEME, customColors: {}, version: 0, updatedAt: null };
  const theme = (THEMES as readonly string[]).includes(row.theme) ? (row.theme as Theme) : DEFAULT_THEME;
  return { theme, customColors: toCustomColors(row.customColors), version: row.version, updatedAt: iso(row.updatedAt) };
}

/**
 * Tema dell'interfaccia di ciascun utente nella sua azienda (azienda e utente dalla sessione). Non è un'azione degli
 * agenti: niente Governor, audit né registro delle azioni. Ogni scrittura è un'unica istruzione condizionata sulla
 * versione letta (compare-and-set): fra scritture concorrenti con la stessa versione ne passa una sola.
 */
@Injectable()
export class ThemeService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async read(owner: OwnerContext): Promise<SettingsRow | undefined> {
    const [row] = await this.db
      .select()
      .from(settings)
      .where(and(eq(settings.organizationId, owner.organizationId), eq(settings.userId, owner.userId)));
    return row;
  }

  async get(owner: OwnerContext): Promise<ThemeSettingsResponse> {
    return toResponse(await this.read(owner));
  }

  /** Sostituzione completa di tema e colori; versione diversa da quella salvata ⇒ 409 `THEME_VERSION_CONFLICT`. */
  async update(owner: OwnerContext, body: UpdateThemeSettingsRequest): Promise<ThemeSettingsResponse> {
    const now = this.clock.now().toISOString();
    const values = { theme: body.theme, customColors: body.customColors, updatedAt: now };
    const [row] =
      body.expectedVersion === 0
        ? await this.db
            .insert(settings)
            .values({ organizationId: owner.organizationId, userId: owner.userId, ...values, version: 1, createdAt: now })
            .onConflictDoNothing({ target: [settings.organizationId, settings.userId] })
            .returning()
        : await this.db
            .update(settings)
            .set({ ...values, version: body.expectedVersion + 1 })
            .where(
              and(
                eq(settings.organizationId, owner.organizationId),
                eq(settings.userId, owner.userId),
                eq(settings.version, body.expectedVersion),
              ),
            )
            .returning();
    if (row) return toResponse(row);
    const current = (await this.read(owner))?.version ?? 0;
    throw new DomainError(
      THEME_VERSION_CONFLICT,
      `Il tema è alla versione ${current}, non ${body.expectedVersion}: rileggilo prima di salvare.`,
      'expectedVersion',
    );
  }
}
