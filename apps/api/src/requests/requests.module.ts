import { Module } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';

@Module({
  controllers: [RequestsController],
  providers: [RequestsService, OutboxService],
  exports: [RequestsService],
})
export class RequestsModule {}
