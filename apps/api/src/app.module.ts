import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController } from './admin/admin.controller';
import { AccessRequestsController } from './access-requests/access-requests.controller';
import { OutboxStatusController } from './outbox/outbox-status.controller';
import { OutboxWorkerModule } from './queue/outbox-worker.module';
import { AuthController } from './auth/auth.controller';
import { ClustersController } from './clusters/clusters.controller';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { RolesGuard } from './common/roles.guard';
import { SupabaseAuthGuard } from './common/supabase-auth.guard';
import { HealthController } from './health/health.controller';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReportingController } from './reporting/reporting.controller';
import { RequestsModule } from './requests/requests.module';
import { UsersController } from './users/users.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true }),
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 240 },
    ]),
    PrismaModule,
    RequestsModule,
    NotificationsModule,
    OutboxWorkerModule,
  ],
  controllers: [
    HealthController,
    AuthController,
    ClustersController,
    ReportingController,
    UsersController,
    AdminController,
    AccessRequestsController,
    OutboxStatusController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SupabaseAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
