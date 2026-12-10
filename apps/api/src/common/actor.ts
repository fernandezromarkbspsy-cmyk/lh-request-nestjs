import type { UserRole } from '@soc5/contracts';

export interface Actor {
  id: string;
  name: string;
  role: UserRole;
  email: string | null;
  opsId: string | null;
  isActive: boolean;
  /** Role the actor is previewing, set only by an allow-listed admin. */
  viewRole: UserRole | null;
  /** Role used for authorization: the view role when present. */
  effectiveRole: UserRole;
}
