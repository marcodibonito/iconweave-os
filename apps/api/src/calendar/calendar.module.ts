import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { CalendarController } from './calendar.controller.js';
import { CalendarService } from './calendar.service.js';

/** Calendario delle scadenze (Google Calendar): l'API accoda e mostra, il worker scrive tramite il Tool Gateway. */
@Module({
  imports: [ImportsModule],
  controllers: [CalendarController],
  providers: [CalendarService],
})
export class CalendarModule {}
