import { describe, expect, it } from 'vitest';
import { decisionVectors, roleStatusMatrix } from './vectors.js';
import { evaluateWorkflow, type WorkflowFacts } from './workflow.js';
import type { WorkflowAction } from './domain.js';

const baseFacts: WorkflowFacts = {
  actorRole: 'fte_ops',
  actorId: 'actor-1',
  ownerId: 'actor-1',
  status: 'PENDING',
  driverId: null,
  approvalStatus: 'APPROVED',
  rejectionReturnRole: null,
  hasEditRemarks: true,
  hasRejectionRemarks: true,
  hasCancellationRemarks: true,
  hasPlateNumber: true,
  hasDriverId: true,
  hasTripNumber: true,
};

describe('workflow decision vectors', () => {
  for (const vector of decisionVectors) {
    it(vector.name, () => {
      const decision = evaluateWorkflow(vector.action, {
        ...baseFacts,
        ...vector.facts,
      });
      expect(decision.allowed).toBe(vector.allowed);
      if (!vector.allowed) expect(decision.reason).toBe(vector.reason);
    });
  }
});

describe('role and status matrix', () => {
  for (const action of roleStatusMatrix.actions) {
    for (const status of roleStatusMatrix.statuses) {
      const allowedRoles =
        roleStatusMatrix.allowedRolesByActionAndStatus[action]?.[status] ?? [];
      for (const role of roleStatusMatrix.roles) {
        it(`${action} / ${status} / ${role}`, () => {
          // The DOC officer can only mark a request docked when no driver is
          // assigned yet; every other case needs an existing driver.
          const facts: WorkflowFacts = {
            ...baseFacts,
            actorRole: role,
            status,
            driverId: action === 'mark-docked' && role === 'doc_officer' ? null : 'driver-1',
          };
          const decision = evaluateWorkflow(action as WorkflowAction, facts);
          expect(decision.allowed).toBe(allowedRoles.includes(role));
        });
      }
    }
  }
});
