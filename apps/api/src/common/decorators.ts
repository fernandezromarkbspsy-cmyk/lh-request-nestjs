import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { UserRole } from '@soc5/contracts';
import type { Actor } from './actor';

export const PUBLIC_ROUTE = 'soc5:public';
export const REQUIRED_ROLES = 'soc5:roles';

/** Marks a route as reachable without a Supabase session. */
export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(PUBLIC_ROUTE, true);

/** Restricts a route to the listed roles, after the view-role override. */
export const Roles = (...roles: UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_ROLES, roles);

export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Actor => {
    const request = context.switchToHttp().getRequest();
    return request.actor as Actor;
  },
);

export const RequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest();
    return (request.headers['x-request-id'] as string) ?? '';
  },
);
