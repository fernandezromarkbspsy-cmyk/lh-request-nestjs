import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  QUEUE_ORDER_SQL,
  REQUEST_STATUSES,
  buildListOrderSql,
  clampQueueLimit,
  encodeQueueCursor,
  evaluateWorkflow,
  nextActionRole,
  type ActionBody,
  type CreateRequestInput,
  type ListQuery,
  type WorkflowAction,
  type WorkflowDecision,
  type WorkflowFacts,
} from '@soc5/contracts';
import { PrismaService } from '../prisma/prisma.service';
import type { Actor } from '../common/actor';
import { OutboxService } from '../outbox/outbox.service';
import { buildListFilterSql, listPageSize, statusesFor } from './list-sql';
import { buildQueueFilterSql } from './queue-sql';
import { serializeRequest, serializeRequestEvent } from './request-shape';
import {
  attachProfileNames,
  buildProfileNameSql,
  profileIdsFor,
  type NameableRow,
} from './request-names';
import { attachMilestoneTimes, buildMilestoneSql } from './request-milestones';
import { attachActorFields, buildActorSql } from './request-actors';

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  // ---------------------------------------------------------------- reads

  /**
   * Ordering, search and page size follow `RequestRepository::paginate()`.
   * PostgreSQL does the ordering, because a status rank is a CASE expression
   * that Prisma cannot express; the rows are then loaded by the ordered ids.
   */
  async list(actor: Actor, query: ListQuery) {
    const perPage = listPageSize(query.per_page);
    const offset = (query.page - 1) * perPage;
    const filters = buildListFilterSql({
      role: actor.effectiveRole,
      status: query.status,
      search: query.search,
      dateFrom: query.date_from,
      dateTo: query.date_to,
    });
    const orderSql = buildListOrderSql(query.sort, query.direction);

    const [idRows, countRows] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT requests.id FROM requests WHERE ${filters.sql} ORDER BY ${orderSql} ` +
          `LIMIT $${filters.params.length + 1} OFFSET $${filters.params.length + 2}`,
        ...filters.params,
        perPage,
        offset,
      ),
      this.prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
        `SELECT count(*)::bigint AS count FROM requests WHERE ${filters.sql}`,
        ...filters.params,
      ),
    ]);

    const ids = idRows.map((row) => row.id);
    const rows = ids.length
      ? await this.prisma.request.findMany({ where: { id: { in: ids } } })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const total = Number(countRows[0]?.count ?? 0);
    const ordered = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const named = await this.decorate(ordered);

    return {
      data: named.map((row) => this.forActor(actor, row)),
      meta: {
        current_page: query.page,
        per_page: perPage,
        total,
        last_page: Math.max(1, Math.ceil(total / perPage)),
      },
    };
  }

  /** Same filters as the list, so a count can never disagree with the rows. */
  async statusCounts(actor: Actor, query: ListQuery) {
    const filters = buildListFilterSql({
      role: actor.effectiveRole,
      search: query.search,
      dateFrom: query.date_from,
      dateTo: query.date_to,
      ignoreStatus: true,
    });
    const grouped = await this.prisma.$queryRawUnsafe<Array<{ status: string; total: bigint }>>(
      `SELECT requests.status::text AS status, count(*)::bigint AS total ` +
        `FROM requests WHERE ${filters.sql} GROUP BY requests.status`,
      ...filters.params,
    );
    const stored = new Map(grouped.map((row) => [row.status, Number(row.total)]));
    const byStatus: Record<string, number> = {};
    for (const status of REQUEST_STATUSES) {
      byStatus[status] = statusesFor(actor.effectiveRole, status).reduce(
        (sum, value) => sum + (stored.get(value) ?? 0),
        0,
      );
    }
    return {
      by_status: byStatus,
      total: grouped.reduce((sum, row) => sum + Number(row.total), 0),
    };
  }

  /**
   * Bounded, role-scoped action queue with an opaque (created_at, id) cursor.
   * The role scope, the order and the cursor follow `RequestRepository::queue()`.
   */
  async queue(actor: Actor, query: ListQuery) {
    const limit = clampQueueLimit(query.limit);
    const filters = buildQueueFilterSql({
      role: actor.effectiveRole,
      dateFrom: query.date_from,
      dateTo: query.date_to,
      cursor: query.cursor,
    });
    const idRows = await this.prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT requests.id FROM requests WHERE ${filters.sql} ORDER BY ${QUEUE_ORDER_SQL} ` +
        `LIMIT $${filters.params.length + 1}`,
      ...filters.params,
      limit + 1,
    );

    const hasMore = idRows.length > limit;
    const pageIds = idRows.slice(0, limit).map((row) => row.id);
    const rows = pageIds.length
      ? await this.prisma.request.findMany({ where: { id: { in: pageIds } } })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const data = (await this.decorate(ordered)).map((row) => this.forActor(actor, row));
    const last = byId.get(pageIds.at(-1) ?? '');

    return {
      data,
      has_more: hasMore,
      next_cursor:
        hasMore && last ? encodeQueueCursor(last.createdAt.toISOString(), last.id) : null,
      limit,
    };
  }

  async show(actor: Actor, id: string) {
    const row = await this.prisma.request.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Request not found');
    this.assertVisible(actor, row);
    return { data: this.forActor(actor, await this.named(row)) };
  }

  async events(actor: Actor, id: string, limit = 50, cursor?: string) {
    await this.show(actor, id);
    const events = await this.prisma.requestEvent.findMany({
      where: { requestId: id, ...(cursor ? { id: { lt: BigInt(cursor) } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(limit, 100) + 1,
    });
    const hasMore = events.length > limit;
    const page = events.slice(0, limit);
    return {
      data: page.map((event) => serializeRequestEvent(event)),
      has_more: hasMore,
      next_cursor: hasMore ? page.at(-1)?.id.toString() ?? null : null,
      limit,
    };
  }

  // --------------------------------------------------------------- writes

  async create(actor: Actor, input: CreateRequestInput) {
    const decision = evaluateWorkflow('create', baseFacts(actor));
    if (!decision.allowed) throw new ForbiddenException('You cannot create requests.');

    const id = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.request.create({
        data: {
          id,
          clusterId: input.cluster_id ?? null,
          cluster: input.cluster,
          region: input.region,
          dockNo: input.dock_no,
          backlogs: input.backlogs,
          truckSize: toPrismaTruckSize(input.truck_size),
          truckType: input.truck_type,
          workflow: 'outbound',
          provideTime: input.provide_time ? new Date(input.provide_time) : null,
          status: 'PENDING',
          createdBy: actor.id,
        },
      });

      const event = await tx.requestEvent.create({
        data: {
          requestId: id,
          actorId: actor.id,
          eventType: 'REQUEST_CREATED',
          toStatus: 'PENDING',
          metadata: { lh_type_request: null },
        },
      });

      await this.notify(tx, {
        requestId: id,
        targetRole: 'fte_ops',
        eventType: 'REQUEST_CREATED',
        title: 'New request',
        body: 'A truck request needs review.',
      });

      await this.outbox.enqueue(tx, {
        eventType: 'notification',
        idempotencyKey: `request_event:${event.id}:notification`,
        aggregateId: id,
        payload: { requestId: id, eventType: 'REQUEST_CREATED' },
      });
      await this.outbox.enqueue(tx, {
        eventType: 'seatalk.provision',
        idempotencyKey: `request_event:${event.id}:seatalk`,
        aggregateId: id,
        payload: { requestId: id },
      });

      return { data: this.forActor(actor, await this.named(request)) };
    });
  }

  async update(actor: Actor, id: string, input: Partial<CreateRequestInput> & { edit_remarks: string }) {
    return this.prisma.$transaction(async (tx) => {
      const request = await this.lock(tx, id);
      const decision = evaluateWorkflow('edit', factsFor(actor, request, {
        edit_remarks: input.edit_remarks,
      }));
      if (!decision.allowed && decision.reason === 'edit_remarks_required') {
        throw new UnprocessableEntityException({
          message: 'The given data was invalid.',
          errors: { edit_remarks: ['Edit remarks are required for this request edit.'] },
        });
      }
      if (!decision.allowed) {
        throw new ForbiddenException('You cannot edit this request at its current workflow stage.');
      }

      const terminal = ['CANCELLED', 'REJECTED', 'DOCKED'].includes(request.status);
      const eventType =
        request.status === 'DOCKED'
          ? 'REQUEST_EDITED_AFTER_DOCKED'
          : terminal
            ? 'REQUEST_EDITED_AFTER_TERMINAL'
            : 'REQUEST_EDITED';

      const data: Prisma.RequestUpdateInput = {
        ...(input.cluster !== undefined ? { cluster: input.cluster } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.dock_no !== undefined ? { dockNo: input.dock_no } : {}),
        ...(input.backlogs !== undefined ? { backlogs: input.backlogs } : {}),
        ...(input.truck_size !== undefined ? { truckSize: toPrismaTruckSize(input.truck_size) } : {}),
      };

      const updated = await tx.request.update({ where: { id }, data });
      const event = await tx.requestEvent.create({
        data: {
          requestId: id,
          actorId: actor.id,
          eventType,
          fromStatus: request.status,
          toStatus: request.status,
          metadata: {
            changes: data as Prisma.InputJsonValue,
            source: 'WEB',
            edit_remarks: input.edit_remarks.trim(),
          },
        },
      });

      if (terminal) {
        await this.notify(tx, {
          requestId: id,
          userId: request.createdBy,
          eventType,
          title: 'Terminal request details corrected',
          body: `Details for request ${id} were corrected. Its ${request.status} status remains unchanged.`,
        });
      } else {
        await this.notify(tx, {
          requestId: id,
          userId: request.createdBy,
          eventType,
          title: 'Request updated',
          body: `Request ${id} was updated.`,
        });
      }

      await this.outbox.enqueue(tx, {
        eventType: 'google-sheets.sync',
        idempotencyKey: `request_event:${event.id}:sheets`,
        aggregateId: id,
        payload: { requestId: id },
      });

      return { data: this.forActor(actor, await this.named(updated)) };
    });
  }

  async action(actor: Actor, id: string, action: WorkflowAction, body: ActionBody) {
    return this.prisma.$transaction(async (tx) => {
      const request = await this.lock(tx, id);
      const facts = factsFor(actor, request, body);
      const decision = evaluateWorkflow(action, facts);

      switch (action) {
        case 'approve':
          this.assertAllowed(decision, request, action);
          return this.finish(tx, actor, request, {
            status: 'REQUESTED',
            eventType: 'REQUEST_APPROVED',
            data: {
              approvalStatus: 'APPROVED',
              approvalSource: 'WEB',
              approvedBy: actor.id,
              approvedAt: new Date(),
              approvalVersion: (request.approvalVersion ?? 0) + 1,
              approvalCorrelationId: randomUUID(),
            },
          });

        case 'reject-ops':
        case 'reject-mm': {
          this.assertAllowed(decision, request, action);
          return this.finish(tx, actor, request, {
            status: 'REJECTED',
            eventType: 'REQUEST_REJECTED',
            data: {
              rejectionRemarks: body.rejection_remarks?.trim() ?? null,
              rejectedBy: actor.id,
              rejectedAt: new Date(),
              approvalStatus: 'REJECTED',
              approvalSource: 'WEB',
              approvalVersion: (request.approvalVersion ?? 0) + 1,
              approvalCorrelationId: randomUUID(),
            },
          });
        }

        case 'cancel': {
          if (!decision.allowed && decision.reason === 'cancellation_remarks_required') {
            throw new UnprocessableEntityException({
              message: 'The given data was invalid.',
              errors: {
                cancellation_remarks: [
                  'Cancellation remarks are required for FTE OPS and FTE MM and must not exceed 2000 characters.',
                ],
              },
            });
          }
          this.assertAllowed(decision, request, action);
          return this.finish(tx, actor, request, {
            status: 'CANCELLED',
            eventType: 'REQUEST_CANCELLED',
            data: {
              cancellationRemarks: body.cancellation_remarks?.trim() ?? null,
              approvalStatus: 'CANCELLED',
              approvalSource: 'WEB',
              rejectionReturnRole: null,
              approvalVersion: (request.approvalVersion ?? 0) + 1,
              approvalCorrelationId: randomUUID(),
            },
            notifyRoles: ['fte_ops', 'fte_mm', 'doc_officer'],
          });
        }

        case 'assign-truck':
          this.assertAllowed(decision, request, action);
          return this.finish(tx, actor, request, {
            status: 'DOCKING',
            eventType: 'TRUCK_ASSIGNED',
            data: {
              plateNumber: body.plate_number?.trim() ?? null,
              provideTime: new Date(),
              ...(body.truck_size ? { truckSize: toPrismaTruckSize(body.truck_size) } : {}),
              ...(body.truck_type ? { truckType: body.truck_type } : {}),
            },
            notifyRoles: ['doc_officer'],
          });

        case 'mark-docked':
          if (actor.effectiveRole === 'doc_officer') {
            return this.assignDriver(tx, actor, request, 'DRIVER_ASSIGNED', body);
          }
          this.assertAllowed(decision, request, action);
          return this.finish(tx, actor, request, {
            status: 'DOCKED',
            eventType: 'TRUCK_DOCKED',
            data: {
              linehaulTripNo: body.linehaul_trip_no?.trim() ?? body.trip_number?.trim() ?? null,
              linehaulTripAt: new Date(),
              dockedTime: new Date(),
            },
            closeApprovals: true,
          });

        case 'reassign-driver':
          this.assertAllowed(decision, request, action);
          return this.assignDriver(tx, actor, request, 'DRIVER_REASSIGNED', body, true);

        case 'update-linehaul-trip': {
          this.assertAllowed(decision, request, action);
          const tripNumber = (body.linehaul_trip_no ?? body.trip_number ?? '').trim();
          if (!tripNumber) {
            throw new UnprocessableEntityException({
              message: 'The given data was invalid.',
              errors: { linehaul_trip_no: ['Linehaul trip number is required.'] },
            });
          }
          const updated = await tx.request.update({
            where: { id },
            data: { linehaulTripNo: tripNumber },
          });
          await tx.requestEvent.create({
            data: {
              requestId: id,
              actorId: actor.id,
              eventType: 'REQUEST_LINEHAUL_TRIP_UPDATED',
              fromStatus: request.status,
              toStatus: request.status,
              metadata: {
                linehaul_trip_no: tripNumber,
                previous_linehaul_trip_no: request.linehaulTripNo,
                source: 'WEB',
              },
            },
          });
          return { data: this.forActor(actor, await this.named(updated)) };
        }

        case 'create':
        case 'edit':
          throw new ConflictException('This action is not available on an existing request.');
      }
    });
  }

  async bulkApprove(actor: Actor, ids: string[]) {
    const decision = evaluateWorkflow('approve', baseFacts(actor));
    if (decision.reason === 'role_not_allowed') {
      throw new ForbiddenException('Only FTE Ops can bulk approve requests.');
    }
    const approved = [];
    for (const id of ids) {
      approved.push(await this.action(actor, id, 'approve', {}));
    }
    return { data: approved, summary: { total: ids.length, succeeded: approved.length } };
  }

  // -------------------------------------------------------------- helpers

  private async finish(
    tx: Prisma.TransactionClient,
    actor: Actor,
    request: { id: string; status: string; createdBy: string },
    input: {
      status: 'REQUESTED' | 'REJECTED' | 'CANCELLED' | 'DOCKING' | 'DOCKED';
      eventType: string;
      data: Prisma.RequestUpdateInput;
      notifyRoles?: Array<'fte_ops' | 'fte_mm' | 'doc_officer'>;
      closeApprovals?: boolean;
    },
  ) {
    const updated = await tx.request.update({
      where: { id: request.id },
      data: { ...input.data, status: input.status },
    });
    const event = await tx.requestEvent.create({
      data: {
        requestId: request.id,
        actorId: actor.id,
        eventType: input.eventType,
        fromStatus: request.status as never,
        toStatus: input.status as never,
        metadata: { source: 'WEB' },
      },
    });

    await this.notify(tx, {
      requestId: request.id,
      userId: request.createdBy,
      eventType: input.eventType,
      title: input.eventType.replaceAll('_', ' '),
      body: `Request ${request.id} is now ${input.status}.`,
    });
    for (const role of input.notifyRoles ?? []) {
      await this.notify(tx, {
        requestId: request.id,
        targetRole: role,
        eventType: input.eventType,
        title: input.eventType.replaceAll('_', ' '),
        body: `Request ${request.id} is now ${input.status}.`,
      });
    }

    await this.outbox.enqueue(tx, {
      eventType: 'google-sheets.sync',
      idempotencyKey: `request_event:${event.id}:sheets`,
      aggregateId: request.id,
      payload: { requestId: request.id },
    });
    if (input.closeApprovals) {
      await this.outbox.enqueue(tx, {
        eventType: 'seatalk.sync',
        idempotencyKey: `request_event:${event.id}:seatalk-close`,
        aggregateId: request.id,
        payload: { requestId: request.id, reason: 'docked' },
      });
    }

    return { data: this.forActor(actor, await this.named(updated)) };
  }

  private async assignDriver(
    tx: Prisma.TransactionClient,
    actor: Actor,
    request: { id: string; status: string; createdBy: string; driverId: string | null },
    eventType: 'DRIVER_ASSIGNED' | 'DRIVER_REASSIGNED',
    body: ActionBody,
    isReassign = false,
  ) {
    const driverId = (body.driver_id ?? '').trim();
    if (!/^\d{1,10}$/.test(driverId)) {
      throw new UnprocessableEntityException({
        message: 'The given data was invalid.',
        errors: { driver_id: ['Driver ID must contain 1 to 10 digits.'] },
      });
    }
    const updated = await tx.request.update({
      where: { id: request.id },
      data: { driverId, driverAssignedAt: new Date(), status: 'DOCKING' },
    });
    const event = await tx.requestEvent.create({
      data: {
        requestId: request.id,
        actorId: actor.id,
        eventType,
        fromStatus: 'DOCKING',
        toStatus: 'DOCKING',
        metadata: {
          driver_id: driverId,
          previous_driver_id: request.driverId,
          source: 'WEB',
          reassigned: isReassign,
        },
      },
    });
    await this.notify(tx, {
      requestId: request.id,
      userId: request.createdBy,
      eventType,
      title: 'Driver assignment complete',
      body: `Driver ID ${driverId} is assigned to request ${request.id}.`,
    });
    await this.outbox.enqueue(tx, {
      eventType: 'google-sheets.sync',
      idempotencyKey: `request_event:${event.id}:sheets`,
      aggregateId: request.id,
      payload: { requestId: request.id },
    });
    return { data: this.forActor(actor, await this.named(updated)) };
  }

  private async notify(
    tx: Prisma.TransactionClient,
    input: {
      requestId: string;
      eventType: string;
      title: string;
      body: string;
      userId?: string;
      targetRole?: 'fte_ops' | 'fte_mm' | 'doc_officer' | 'ops_pic';
    },
  ) {
    await tx.notification.create({
      data: {
        requestId: input.requestId,
        userId: input.userId ?? null,
        targetRole: input.targetRole ?? null,
        eventType: input.eventType,
        title: input.title,
        body: input.body,
      },
    });
  }

  /** SELECT ... FOR UPDATE, then load the row inside the same transaction. */
  private async lock(tx: Prisma.TransactionClient, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM requests WHERE id = ${id}::uuid FOR UPDATE
    `;
    if (rows.length === 0) throw new NotFoundException('Request not found');
    return tx.request.findUniqueOrThrow({ where: { id } });
  }

  private assertVisible(actor: Actor, row: { createdBy: string }): void {
    const role = actor.effectiveRole;
    if (role === 'ops_pic' || role === 'fte_ops' || role === 'fte_mm' || role === 'doc_officer') {
      return;
    }
    if (row.createdBy !== actor.id) {
      throw new ForbiddenException('You cannot view this request.');
    }
  }

  private assertAllowed(
    decision: WorkflowDecision,
    request: { status: string },
    action: string,
  ): void {
    if (decision.allowed) return;
    switch (decision.reason) {
      case 'role_not_allowed':
      case 'role_or_status_not_allowed':
        throw new ForbiddenException('You do not have permission to do this.');
      case 'status_not_allowed':
        throw new ConflictException(`Cannot ${action} a ${request.status} request.`);
      case 'approval_required':
        throw new ConflictException(
          'FTE MM can assign a truck only after FTE Ops approves the request.',
        );
      case 'driver_already_assigned':
        throw new ConflictException(
          'A Driver ID is already assigned. Use the explicit reassignment action.',
        );
      case 'driver_not_assigned':
        throw new ConflictException(
          'A Driver ID must already be assigned before it can be reassigned.',
        );
      case 'driver_required':
        throw new UnprocessableEntityException({
          message: 'The given data was invalid.',
          errors: { driver_id: ['Driver ID is required before entering the linehaul trip number.'] },
        });
      case 'plate_number_required':
        throw new UnprocessableEntityException({
          message: 'The given data was invalid.',
          errors: { plate_number: ['Plate number is required.'] },
        });
      default:
        throw new ForbiddenException('You do not have permission to do this.');
    }
  }

  /**
   * Attach `ob_fte_name` and `created_by_name` in one profiles query, as the
   * Laravel left joins do.
   */
  private async withNames<T extends NameableRow>(rows: T[]) {
    const lookup = buildProfileNameSql(profileIdsFor(rows));
    if (!lookup) return attachProfileNames(rows, new Map());

    const found = await this.prisma.$queryRawUnsafe<Array<{ id: string; name: string | null }>>(
      lookup.sql,
      ...lookup.params,
    );
    const names = new Map<string, string>();
    for (const profile of found) {
      if (profile.name !== null) names.set(profile.id, profile.name);
    }
    return attachProfileNames(rows, names);
  }

  /**
   * `provide_time` and `docked_time` come from the latest TRUCK_ASSIGNED and
   * TRUCK_DOCKED events, as `RequestRepository::withWorkflowActors()` does.
   */
  private async withMilestones<T extends { id: string }>(rows: T[]) {
    const lookup = buildMilestoneSql(rows.map((row) => row.id));
    if (!lookup) return attachMilestoneTimes(rows, []);

    const latest = await this.prisma.$queryRawUnsafe<
      Array<{ request_id: string; event_type: string; created_at: Date }>
    >(lookup.sql, ...lookup.params);
    return attachMilestoneTimes(rows, latest);
  }

  /**
   * `fte_ops`, `mm_fte` and `doc_officer` come from the latest approved,
   * assigned and driver events, as `RequestRepository::withWorkflowActors()`
   * does. No name falls back to the request creator.
   */
  private async withActors<T extends { id: string }>(rows: T[]) {
    const lookup = buildActorSql(rows.map((row) => row.id));
    if (!lookup) return attachActorFields(rows, []);

    const latest = await this.prisma.$queryRawUnsafe<
      Array<{
        request_id: string;
        event_type: string;
        actor_id: string | null;
        actor_name: string | null;
      }>
    >(lookup.sql, ...lookup.params);
    return attachActorFields(rows, latest);
  }

  /** Names, milestone times and workflow actors, one query each. */
  private async decorate<T extends NameableRow & { id: string }>(rows: T[]) {
    const [named, milestones, actors] = await Promise.all([
      this.withNames(rows),
      this.withMilestones(rows),
      this.withActors(rows),
    ]);
    return named.map((row, index) => ({ ...row, ...milestones[index], ...actors[index] }));
  }

  private async named<T extends NameableRow & { id: string }>(row: T) {
    return (await this.decorate([row]))[0];
  }

  /**
   * One request in the Laravel wire shape: snake_case keys, `display_status`
   * and `next_action_role`, as `RequestRepository::forActor()` returns it.
   */
  private forActor(actor: Actor, row: Record<string, any>): Record<string, unknown> {
    return serializeRequest(
      row as never,
      actor.effectiveRole,
      displayStatus(actor.effectiveRole, row.status),
      nextActionRole({ status: row.status, driver_id: row.driverId ?? row.driver_id ?? null }),
    );
  }
}

function baseFacts(actor: Actor): WorkflowFacts {
  return {
    actorRole: actor.effectiveRole,
    actorId: actor.id,
    ownerId: null,
    status: '',
    driverId: null,
    approvalStatus: null,
    rejectionReturnRole: null,
    hasEditRemarks: false,
    hasRejectionRemarks: false,
    hasCancellationRemarks: false,
    hasPlateNumber: false,
    hasDriverId: false,
    hasTripNumber: false,
  };
}

function factsFor(
  actor: Actor,
  request: {
    status: string;
    driverId: string | null;
    createdBy: string;
    approvalStatus: string | null;
    rejectionReturnRole: string | null;
  },
  body: Partial<ActionBody> & { edit_remarks?: string },
): WorkflowFacts {
  return {
    actorRole: actor.effectiveRole,
    actorId: actor.id,
    ownerId: request.createdBy,
    status: request.status,
    driverId: request.driverId,
    approvalStatus: request.approvalStatus,
    rejectionReturnRole: request.rejectionReturnRole,
    hasEditRemarks: Boolean(body.edit_remarks?.trim()),
    hasRejectionRemarks: Boolean(body.rejection_remarks?.trim() || body.remarks?.trim()),
    hasCancellationRemarks: Boolean(body.cancellation_remarks?.trim() || body.remarks?.trim()),
    hasPlateNumber: Boolean(body.plate_number?.trim()),
    hasDriverId: Boolean(body.driver_id?.trim()),
    hasTripNumber: Boolean(body.linehaul_trip_no?.trim() || body.trip_number?.trim()),
  };
}

function displayStatus(role: string, status: string): string {
  if (status === 'DOCKING' && role === 'fte_mm') return 'ASSIGNED';
  if (status === 'REROUTED' && (role === 'fte_mm' || role === 'doc_officer')) return 'PENDING';
  return status;
}

function toPrismaTruckSize(value: string) {
  const map: Record<string, string> = {
    '4W': 'W4',
    '6W': 'W6',
    '10W': 'W10',
    '6WF': 'W6F',
    '4WAUV': 'W4AUV',
    '4WCV': 'W4CV',
  };
  return (map[value] ?? value) as never;
}

