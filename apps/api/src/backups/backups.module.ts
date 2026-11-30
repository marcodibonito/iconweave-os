import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { BackupsController } from './backups.controller.js';
import { BackupsService } from './backups.service.js';

/** Backup cifrati e prova di ripristino (`/backups`): l'API accoda e mostra, il worker copia e ripristina. */
@Module({
  imports: [ImportsModule],
  controllers: [BackupsController],
  providers: [BackupsService],
})
export class BackupsModule {}
