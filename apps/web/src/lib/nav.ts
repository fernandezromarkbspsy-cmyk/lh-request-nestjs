import type { UserRole } from '@soc5/contracts';

export interface NavItem {
  href: string;
  label: string;
  roles?: UserRole[];
}

/** Route map ported from frontend/src/lib/routes.ts. Paths stay the same. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Overview' },
  { href: '/outbound/lh-request', label: 'Outbound requests', roles: ['ops_pic', 'fte_ops', 'fte_mm'] },
  { href: '/midmile/truck-request', label: 'Midmile requests', roles: ['ops_pic', 'fte_ops', 'fte_mm'] },
  { href: '/docking', label: 'Docking confirmation', roles: ['ops_pic', 'doc_officer', 'fte_mm'] },
  { href: '/kpi', label: 'KPI', roles: ['ops_pic', 'fte_ops', 'fte_mm'] },
  { href: '/users', label: 'Users', roles: ['ops_pic'] },
  { href: '/config/cluster-mapping', label: 'Cluster mapping', roles: ['ops_pic'] },
  { href: '/admin/audit', label: 'Audit log', roles: ['ops_pic'] },
  { href: '/admin/directory', label: 'Directory health', roles: ['ops_pic'] },
  { href: '/admin/seatalk', label: 'SeaTalk health', roles: ['ops_pic'] },
  { href: '/admin/access-requests', label: 'Access requests', roles: ['ops_pic'] },
];

export function navFor(role: UserRole): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(role));
}
