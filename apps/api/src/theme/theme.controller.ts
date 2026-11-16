import { Body, Controller, Get, Inject, Put, UseGuards } from '@nestjs/common';
import type { ThemeSettingsResponse } from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { parseThemeUpdate } from './theme-request.js';
import { ThemeService } from './theme.service.js';

/**
 * Tema dell'interfaccia dell'utente entrato, accanto a `GET /me`: azienda e utente vengono sempre dalla sessione.
 * Il corpo del `PUT` si valida qui (`parseThemeUpdate`) per indicare nel 400 il colore esatto che non va.
 */
@Controller('me/theme')
@UseGuards(OwnerSessionGuard)
export class ThemeController {
  constructor(@Inject(ThemeService) private readonly service: ThemeService) {}

  @Get()
  get(@CurrentOwner() owner: OwnerContext): Promise<ThemeSettingsResponse> {
    return this.service.get(owner);
  }

  @Put()
  update(@CurrentOwner() owner: OwnerContext, @Body() body: unknown): Promise<ThemeSettingsResponse> {
    return this.service.update(owner, parseThemeUpdate(body));
  }
}
