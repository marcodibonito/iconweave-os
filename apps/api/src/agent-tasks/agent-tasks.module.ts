import { Module } from '@nestjs/common';
import { AgentTasksController } from './agent-tasks.controller.js';
import { AgentTasksService } from './agent-tasks.service.js';

@Module({
  controllers: [AgentTasksController],
  providers: [AgentTasksService],
})
export class AgentTasksModule {}
