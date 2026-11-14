import { Module } from '@nestjs/common';
import { ImportsModule } from '../imports/imports.module.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';

/** Motore delle approvazioni visto dal proprietario: l'API decide e accoda, il worker esegue tramite il Tool Gateway. */
@Module({
  imports: [ImportsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
})
export class ApprovalsModule {}
