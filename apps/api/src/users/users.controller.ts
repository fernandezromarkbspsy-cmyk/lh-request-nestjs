import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { USER_ROLES, type Actor, type UserRole } from '@soc5/contracts';
import { CurrentActor, Roles } from '../common/decorators';
import { ZodBody } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';

const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().optional(),
  ops_id: z.string().min(1).max(60).optional(),
  role: z.enum(USER_ROLES),
});

const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  role: z.enum(USER_ROLES).optional(),
  is_active: z.boolean().optional(),
});

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query('search') search?: string) {
    const term = (search ?? '').trim();
    const rows = await this.prisma.profile.findMany({
      where: term
        ? {
            OR: [
              { name: { contains: term, mode: 'insensitive' } },
              { email: { contains: term, mode: 'insensitive' } },
              { opsId: { contains: term, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      take: 500,
    });
    return { data: rows };
  }

  @Post()
  @Roles('ops_pic')
  async create(@Body(new ZodBody(createUserSchema)) body: z.infer<typeof createUserSchema>) {
    const row = await this.prisma.profile.create({
      data: {
        id: randomUUID(),
        name: body.name,
        email: body.email ?? null,
        opsId: body.ops_id ?? null,
        role: body.role as UserRole,
      },
    });
    return { data: row };
  }

  @Put(':id')
  @Roles('ops_pic')
  async update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodBody(updateUserSchema)) body: z.infer<typeof updateUserSchema>,
  ) {
    if (id === actor.id && body.role && body.role !== actor.role) {
      throw new ForbiddenException('You cannot change your own role.');
    }
    const row = await this.prisma.profile.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.role ? { role: body.role as UserRole } : {}),
        ...(body.is_active !== undefined ? { isActive: body.is_active } : {}),
      },
    });
    return { data: row };
  }

  @Patch(':id/disable')
  @Roles('ops_pic')
  async disable(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.prisma.profile.update({ where: { id }, data: { isActive: false } }) };
  }

  @Patch(':id/enable')
  @Roles('ops_pic')
  async enable(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.prisma.profile.update({ where: { id }, data: { isActive: true } }) };
  }
}
