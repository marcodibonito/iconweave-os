import { BadRequestException } from '@nestjs/common';
import { type UpdateThemeSettingsRequest, updateThemeSettingsSchema } from '@iconweave/contracts';

/**
 * Corpo di `PUT /me/theme` validato con lo schema dei contratti. A differenza degli altri corpi, il 400 indica il campo
 * esatto (`theme`, `expectedVersion`, `customColors` o `customColors.<nome>`), perché l'interfaccia mostra l'errore
 * accanto al colore che non va.
 */
export function parseThemeUpdate(body: unknown): UpdateThemeSettingsRequest {
  const result = updateThemeSettingsSchema.safeParse(body);
  if (result.success) return result.data;
  const [first] = result.error.issues;
  const field = (first?.path ?? []).filter((segment) => typeof segment === 'string' || typeof segment === 'number').join('.');
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: result.error.issues.map((issue) => issue.message),
  });
}
