import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UnprocessableEntityException,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  actionBodySchema,
  createRequestSchema,
  listQuerySchema,
  WORKFLOW_ACTIONS,
  type ActionBody,
  type CreateRequestInput,
  type ListQuery,
  type WorkflowAction,
} from '@soc5/contracts';
import { CurrentActor } from '../common/decorators';
import type { Actor } from '../common/actor';
import { ZodBody } from '../common/zod.pipe';
import { IdempotencyInterceptor } from '../common/idempotency.interceptor';
import { RequestsService } from './requests.service';

const updateSchema = createRequestSchema.partial().extend({
  edit_remarks: z.string().min(1).max(2000),
});

@ApiTags('requests')
@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Get()
  list(
    @CurrentActor() actor: Actor,
    @Query(new ZodBody(listQuerySchema)) query: ListQuery,
  ) {
    return this.requests.list(actor, query);
  }

  @Get('status-counts')
  statusCounts(
    @CurrentActor() actor: Actor,
    @Query(new ZodBody(listQuerySchema)) query: ListQuery,
  ) {
    return this.requests.statusCounts(actor, query);
  }

  @Get('queue')
  queue(
    @CurrentActor() actor: Actor,
    @Query(new ZodBody(listQuerySchema)) query: ListQuery,
  ) {
    return this.requests.queue(actor, query);
  }

  @Post()
  @UseInterceptors(IdempotencyInterceptor)
  create(
    @CurrentActor() actor: Actor,
    @Body(new ZodBody(createRequestSchema)) body: CreateRequestInput,
  ) {
    return this.requests.create(actor, body);
  }

  @Post('bulk-approve')
  @UseInterceptors(IdempotencyInterceptor)
  bulkApprove(
    @CurrentActor() actor: Actor,
    @Body(new ZodBody(z.object({ ids: z.array(z.string().uuid()).min(1).max(100) })))
    body: { ids: string[] },
  ) {
    return this.requests.bulkApprove(actor, body.ids);
  }

  @Get(':id')
  show(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.show(actor, id);
  }

  @Get(':id/events')
  @ApiOperation({ summary: 'Bounded request activity page' })
  events(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.requests.events(actor, id, Number(limit ?? 50), cursor);
  }

  @Put(':id')
  @UseInterceptors(IdempotencyInterceptor)
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(updateSchema)) body: Partial<CreateRequestInput> & { edit_remarks: string },
  ) {
    return this.requests.update(actor, id, body);
  }

  @Post(':id/:action')
  @UseInterceptors(IdempotencyInterceptor)
  action(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body(new ZodBody(actionBodySchema)) body: ActionBody,
  ) {
    if (!WORKFLOW_ACTIONS.includes(action as WorkflowAction)) {
      throw new UnprocessableEntityException({
        message: 'The given data was invalid.',
        errors: { action: ['Unknown action.'] },
      });
    }
    return this.requests.action(actor, id, action as WorkflowAction, body);
  }
}
