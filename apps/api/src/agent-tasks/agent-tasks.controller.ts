import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  type AgentTaskClosureAcceptRequest,
  agentTaskClosureAcceptSchema,
  type AgentTaskClosureDeclineRequest,
  agentTaskClosureDeclineSchema,
  agentTaskCreateSchema,
  type AgentTaskCreateRequest,
  type AgentTaskDetailResponse,
  type AgentTaskHeartbeatResponse,
  agentTaskHeartbeatUpdateSchema,
  type AgentTaskHeartbeatUpdateRequest,
  type AgentTaskHeartbeatVersionListResponse,
  agentTaskHeartbeatVersionsQuerySchema,
  type AgentTaskHeartbeatVersionsQuery,
  agentTaskListQuerySchema,
  type AgentTaskListQuery,
  type AgentTaskListResponse,
  agentTaskNoteCreateSchema,
  type AgentTaskNoteCreateRequest,
  agentTaskNoteListQuerySchema,
  type AgentTaskNoteListQuery,
  type AgentTaskNoteListResponse,
  type AgentTaskNoteResponse,
  agentTaskQuestionsAnswerSchema,
  type AgentTaskQuestionsAnswerRequest,
  type AgentTaskSummaryResponse,
  agentTaskTimelineQuerySchema,
  type AgentTaskTimelineQuery,
  type AgentTaskTimelineResponse,
  type AgentTaskTakeOverRequest,
  agentTaskTakeOverSchema,
  agentTaskTransitionSchema,
  type AgentTaskTransitionRequest,
  agentTaskUpdateSchema,
  type AgentTaskUpdateRequest,
} from '@iconweave/contracts';
import type { OwnerContext } from '../auth/auth.service.js';
import { CurrentOwner, OwnerSessionGuard } from '../auth/owner-session.guard.js';
import { AgentTasksService } from './agent-tasks.service.js';

/** Compiti degli agenti e battito, riservati al proprietario. Nessuna cancellazione: si annulla con un motivo. */
@Controller('tasks')
@UseGuards(OwnerSessionGuard)
export class AgentTasksController {
  constructor(@Inject(AgentTasksService) private readonly tasks: AgentTasksService) {}

  @Get()
  list(@CurrentOwner() owner: OwnerContext, @Query({ schema: agentTaskListQuerySchema }) query: AgentTaskListQuery): Promise<AgentTaskListResponse> {
    return this.tasks.list(owner, query);
  }

  @Post()
  create(@CurrentOwner() owner: OwnerContext, @Body({ schema: agentTaskCreateSchema }) body: AgentTaskCreateRequest): Promise<AgentTaskDetailResponse> {
    return this.tasks.create(owner, body);
  }

  // Le rotte del riepilogo e del battito prima di `:id`.
  @Get('summary')
  summary(@CurrentOwner() owner: OwnerContext): Promise<AgentTaskSummaryResponse> {
    return this.tasks.summary(owner);
  }

  @Get('heartbeat')
  heartbeat(@CurrentOwner() owner: OwnerContext): Promise<AgentTaskHeartbeatResponse> {
    return this.tasks.heartbeat(owner);
  }

  @Put('heartbeat')
  setHeartbeat(
    @CurrentOwner() owner: OwnerContext,
    @Body({ schema: agentTaskHeartbeatUpdateSchema }) body: AgentTaskHeartbeatUpdateRequest,
  ): Promise<AgentTaskHeartbeatResponse> {
    return this.tasks.setHeartbeat(owner, body);
  }

  @Get('heartbeat/versions')
  heartbeatVersions(
    @CurrentOwner() owner: OwnerContext,
    @Query({ schema: agentTaskHeartbeatVersionsQuerySchema }) query: AgentTaskHeartbeatVersionsQuery,
  ): Promise<AgentTaskHeartbeatVersionListResponse> {
    return this.tasks.heartbeatVersions(owner, query);
  }

  @Get(':id')
  get(@CurrentOwner() owner: OwnerContext, @Param('id') id: string): Promise<AgentTaskDetailResponse> {
    return this.tasks.get(owner, id);
  }

  @Patch(':id')
  update(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskUpdateSchema }) body: AgentTaskUpdateRequest,
  ): Promise<AgentTaskDetailResponse> {
    return this.tasks.update(owner, id, body);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  transition(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskTransitionSchema }) body: AgentTaskTransitionRequest,
  ): Promise<AgentTaskDetailResponse> {
    return this.tasks.transition(owner, id, body);
  }

  @Post(':id/closure/accept')
  @HttpCode(200)
  acceptClosure(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskClosureAcceptSchema }) body: AgentTaskClosureAcceptRequest,
  ): Promise<AgentTaskDetailResponse> {
    return this.tasks.acceptClosure(owner, id, body);
  }

  @Post(':id/closure/decline')
  @HttpCode(200)
  declineClosure(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskClosureDeclineSchema }) body: AgentTaskClosureDeclineRequest,
  ): Promise<AgentTaskDetailResponse> {
    return this.tasks.declineClosure(owner, id, body);
  }

  @Post(':id/take-over')
  @HttpCode(200)
  takeOver(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskTakeOverSchema }) body: AgentTaskTakeOverRequest,
  ): Promise<AgentTaskDetailResponse> {
    return this.tasks.takeOver(owner, id, body);
  }

  @Get(':id/notes')
  notes(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Query({ schema: agentTaskNoteListQuerySchema }) query: AgentTaskNoteListQuery,
  ): Promise<AgentTaskNoteListResponse> {
    return this.tasks.notes(owner, id, query);
  }

  @Get(':id/timeline')
  timeline(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Query({ schema: agentTaskTimelineQuerySchema }) query: AgentTaskTimelineQuery,
  ): Promise<AgentTaskTimelineResponse> {
    return this.tasks.timeline(owner, id, query);
  }

  @Post(':id/notes')
  addNote(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskNoteCreateSchema }) body: AgentTaskNoteCreateRequest,
  ): Promise<AgentTaskNoteResponse> {
    return this.tasks.addNote(owner, id, body);
  }

  @Post(':id/questions/answer')
  answerQuestions(
    @CurrentOwner() owner: OwnerContext,
    @Param('id') id: string,
    @Body({ schema: agentTaskQuestionsAnswerSchema }) body: AgentTaskQuestionsAnswerRequest,
  ): Promise<AgentTaskNoteResponse> {
    return this.tasks.answerQuestions(owner, id, body);
  }
}
