import { z } from 'zod';
import {
  APPROVAL_STATUSES,
  REQUEST_STATUSES,
  TRUCK_SIZES,
  TRUCK_TYPES,
  USER_ROLES,
} from './domain.js';
import {
  MAX_REQUEST_LIST_SEARCH_LENGTH,
  REQUEST_LIST_SORT_COLUMNS,
} from './request-list.js';

/** Error envelope kept identical to the Laravel API. */
export const apiErrorSchema = z.object({
  message: z.string(),
  errors: z.record(z.array(z.string())).optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

export const listMetaSchema = z.object({
  current_page: z.number().int(),
  per_page: z.number().int(),
  total: z.number().int(),
  last_page: z.number().int(),
});

export const actorSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  role: z.enum(USER_ROLES),
  email: z.string().nullable(),
  opsId: z.string().nullable(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean().optional(),
});
export type Actor = z.infer<typeof actorSchema>;

export const requestRowSchema = z.object({
  id: z.string().uuid(),
  request_timestamp: z.string(),
  cluster_id: z.string().uuid().nullable(),
  cluster: z.string(),
  region: z.string(),
  dock_no: z.string(),
  backlogs: z.number().int(),
  truck_size: z.enum(TRUCK_SIZES),
  truck_type: z.enum(TRUCK_TYPES),
  plate_number: z.string().nullable(),
  provide_time: z.string().nullable(),
  linehaul_trip_no: z.string().nullable(),
  docked_time: z.string().nullable(),
  status: z.enum(REQUEST_STATUSES),
  workflow: z.string().nullable(),
  driver_id: z.string().nullable(),
  rejection_remarks: z.string().nullable(),
  created_by: z.string().uuid(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const createRequestSchema = z.object({
  cluster_id: z.string().uuid().optional(),
  cluster: z.string().min(1).max(120),
  region: z.string().min(1).max(120),
  dock_no: z.string().min(1).max(60),
  backlogs: z.number().int().min(0).default(0),
  truck_size: z.enum(TRUCK_SIZES),
  truck_type: z.enum(TRUCK_TYPES),
  workflow: z.enum(['OUTBOUND', 'LINEHAUL']).optional(),
  provide_time: z.string().datetime().optional(),
});
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const updateRequestSchema = createRequestSchema.partial().extend({
  edit_remarks: z.string().min(1).max(1000),
});

export const editRemarksSchema = z.object({ edit_remarks: z.string().min(1) });

export const actionBodySchema = z.object({
  remarks: z.string().max(1000).optional(),
  rejection_remarks: z.string().max(1000).optional(),
  cancellation_remarks: z.string().max(1000).optional(),
  plate_number: z.string().max(40).optional(),
  driver_id: z.string().max(80).optional(),
  trip_number: z.string().max(80).optional(),
  linehaul_trip_no: z.string().max(80).optional(),
  truck_size: z.enum(TRUCK_SIZES).optional(),
  truck_type: z.enum(TRUCK_TYPES).optional(),
});
export type ActionBody = z.infer<typeof actionBodySchema>;

export const statusCountsSchema = z.record(z.enum(REQUEST_STATUSES), z.number());
export type StatusCounts = z.infer<typeof statusCountsSchema>;

export const approvalStateSchema = z.object({
  requestId: z.string().uuid(),
  approvalStatus: z.enum(APPROVAL_STATUSES),
  rejectionReturnRole: z.enum(USER_ROLES).nullable(),
});
export type ApprovalState = z.infer<typeof approvalStateSchema>;

export const listQuerySchema = z.object({
  status: z.enum(REQUEST_STATUSES).optional(),
  workflow: z.enum(['OUTBOUND', 'LINEHAUL']).optional(),
  search: z.string().max(MAX_REQUEST_LIST_SEARCH_LENGTH).optional(),
  sort: z.enum(REQUEST_LIST_SORT_COLUMNS).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
  date_from: z.string().optional(),
  date_to: z.string().optional(),
  per_page: z.coerce.number().int().min(1).max(100).default(20),
  page: z.coerce.number().int().min(1).default(1),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
