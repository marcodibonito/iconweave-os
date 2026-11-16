import { Module } from '@nestjs/common';
import { ThemeController } from './theme.controller.js';
import { ThemeService } from './theme.service.js';

/** Tema dell'interfaccia, preferenza di ciascun utente: `GET|PUT /me/theme`. */
@Module({
  controllers: [ThemeController],
  providers: [ThemeService],
})
export class ThemeModule {}
