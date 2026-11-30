import { type DynamicModule, Module } from '@nestjs/common';
import { EventDistributor } from './event-distributor.js';
import { EVENT_STREAM_SETTINGS, type EventStreamSettings, eventStreamSettings } from './event-stream-settings.js';
import { EventsController } from './events.controller.js';

/**
 * Aggiornamenti in tempo reale: flusso SSE `GET /events/stream` del proprietario e distributore degli eventi di dominio
 * (un solo `LISTEN` per processo). Gli eventi li scrivono i trigger del database; qui si inoltrano e basta.
 */
@Module({})
export class EventsModule {
  static register(settings: Partial<EventStreamSettings> = {}): DynamicModule {
    return {
      module: EventsModule,
      controllers: [EventsController],
      providers: [EventDistributor, { provide: EVENT_STREAM_SETTINGS, useValue: eventStreamSettings(settings) }],
      exports: [EventDistributor],
    };
  }
}
