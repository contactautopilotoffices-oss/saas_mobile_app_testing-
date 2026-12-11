import { isRouteEnabled } from './moduleFilter';

/**
 * Role → property module access. ONE source of truth for:
 *  - the property layout's screen guard (utils/api/mobileApi.ts getRoleAllowedPaths /
 *    isPropertyPathAllowedForRole, used by app/property/[propertyId]/_layout.tsx)
 *  - the property layout sidebar (filterNavItemsByRole)
 *  - any other menu (drawer, bottom nav) that wants to agree with the guard:
 *    call isRouteAllowedForRole(route, role) per item.
 *
 * A "module" is the first path segment under /property/{id}/ (e.g. `stock` covers
 * `stock`, `stock/...`; `tenant` covers `tenant/requests` etc.).
 *
 * Web evidence (saas_one, read only) per role group:
 *
 *  full access — property_admin, org_admin, org_super_admin, ops_super_admin, master_admin, owner
 *    app/property/[propertyId]/layout.tsx:199-206 (returns [basePath] = every page), dashboard
 *    PropertyAdminDashboard.tsx:96 (all tabs incl. reports/users/escalation/ppm/procurement/cafeteria);
 *    UnifiedDashboard.tsx:216,220,236,268. Mobile-only admin aliases (super_admin, admin, manager,
 *    property_manager, facility_manager, spoc, administrator) are treated as property admin by the
 *    mobile dashboard dispatch, and web sends unlisted roles to /dashboard → PropertyAdminDashboard
 *    (layout.tsx:232-233, dashboard/page.tsx:39), so they keep full access.
 *  staff (+employee; mobile STAFF_ROLES maintenance_staff/technician/helper/cleaner)
 *    UnifiedDashboard.tsx:294 → StaffDashboard.tsx:70 tabs requests, visitors, rooms, diesel,
 *    electricity, water, stock, checklist (handleTabChange :548-660).
 *  mst (+maintenance)
 *    UnifiedDashboard.tsx:295 → MstDashboard.tsx:66 tabs requests, visitors, diesel, electricity,
 *    water, checklist (handleTabChange :713-804). No rooms, no stock.
 *  security (+security_guard, guard)
 *    UnifiedDashboard.tsx:296 → SecurityDashboard.tsx:30 tabs requests, checkinout, visitors, diesel,
 *    checklist, meeting_rooms (handleTabChange :318-433). `water` is NOT on web: kept because the
 *    mobile security menu (security/index.tsx:204) and CAPABILITY_MATRIX give it (unsure → allow).
 *  soft service (soft_service_manager/_supervisor/_staff, soft_services, housekeeping_manager)
 *    dashboard/page.tsx:33-36, UnifiedDashboard.tsx:263 → SoftServiceManagerDashboard.tsx:44 tabs
 *    stock, scanner, requests (web 196be13a: manager + supervisor), checklist. `tickets` stays allowed for the
 *    whole group (GlobalBottomNav shows it to everyone).
 *  tenant (+tenant_user, client, resident, tenant_admin)
 *    UnifiedDashboard.tsx:257, layout.tsx:207-211 → TenantDashboard.tsx:34 tabs requests, visitors,
 *    room_booking, ppm (read-only PPM calendar, :580).
 *  super_tenant
 *    UnifiedDashboard.tsx:252 → SuperTenantDashboard.tsx:28,471-490 requests, visitors, room_booking;
 *    read-only PPM kept for parity with tenant.
 *  vendor (+food_vendor)
 *    layout.tsx:227-231 (/vendor), vendor/page.tsx → FoodVendorDashboard.tsx portal/history/shops
 *    (:452-666) = mobile cafeteria + vendor screens.
 *  procurement (+purchase_manager, purchase_executive)
 *    login/page.tsx:414-415, UnifiedDashboard.tsx:241 → ProcurementDashboard.tsx:76 (incl.
 *    manage-items / stock-settings / monthly-requisitions → mobile stock).
 *  accounts
 *    frontend/lib/auth/silos.ts ACCOUNTS_ONLY_ROLES (Payment Tracker = mobile procurement),
 *    UnifiedDashboard.tsx:247.
 *  hr (+hr_head, hr_manager, hr_ops)
 *    login/page.tsx:363-364 → /{org}/hr-tickets only; no FMS property modules. hr_manager / hr_ops
 *    are unlisted in web layout.tsx:197-235 getRoleAllowedPaths → default = dashboard only.
 *    Their workspace is the org-wide HR routes below (HR_WORKSPACE_ROUTES), not property modules.
 *
 * Always allowed for every role: the property home (index), dashboard, settings, profile,
 * notifications, and the role's own home screen. `tickets` is allowed for every mapped role
 * (every web role dashboard has a requests tab except soft-service / food vendor, and mobile's
 * GlobalBottomNav shows Tickets to everyone; the server scopes the list).
 *
 * Unknown roles (not mapped below) and unknown path segments (not in KNOWN_MODULE_SEGMENTS,
 * e.g. gamification) are NOT blocked — fail open.
 */

/** Roles that see every property module (web layout.tsx:199-206 + mobile admin aliases). */
export const FULL_ACCESS_ROLES: readonly string[] = [
  'property_admin',
  'org_admin',
  'org_super_admin',
  'ops_super_admin',
  'master_admin',
  'owner',
  'super_admin',
  'admin',
  'manager',
  'property_manager',
  'facility_manager',
  'spoc',
  'administrator',
];

/** Modules every signed-in role may open (plus the property home). */
export const ALWAYS_ALLOWED_SEGMENTS: readonly string[] = [
  'dashboard',
  'settings',
  'profile',
  'notifications',
  'tickets',
];

/**
 * Every module segment the guard knows. A segment NOT listed here is unknown and is
 * allowed for everyone (fail open), e.g. `gamification`.
 */
export const KNOWN_MODULE_SEGMENTS: readonly string[] = [
  'dashboard', 'settings', 'profile', 'notifications',
  'tickets', 'users', 'visitors', 'security', 'rooms',
  'diesel', 'electricity', 'water', 'cafeteria', 'vendor',
  'stock', 'procurement', 'checklist', 'ppm', 'escalation',
  'reports', 'snags', 'tenant', 'lovable-mst', 'assets',
];

type RoleGroup =
  | 'staff' | 'mst' | 'security' | 'soft_service' | 'tenant' | 'super_tenant'
  | 'vendor' | 'procurement' | 'accounts' | 'hr' | 'tech' | 'it' | 'design';

/** Group → modules on top of ALWAYS_ALLOWED_SEGMENTS. Evidence in the header comment. */
export const ROLE_GROUP_MODULES: Record<RoleGroup, readonly string[]> = {
  // ppm: web 4960b80f gave MST and Staff the PPM calendar (mark done, edit, upload documents; no Excel import).
  staff:        ['visitors', 'rooms', 'diesel', 'electricity', 'water', 'stock', 'checklist', 'ppm', 'lovable-mst', 'assets'],
  // stock: web MstDashboard's universal scanner opens /stock/scan for stock QR / barcodes (MstDashboard.tsx:1104-1107)
  mst:          ['visitors', 'diesel', 'electricity', 'water', 'checklist', 'ppm', 'stock', 'lovable-mst', 'assets'],
  security:     ['security', 'visitors', 'rooms', 'diesel', 'water', 'checklist'],
  soft_service: ['stock', 'checklist'],
  tenant:       ['tenant', 'visitors', 'rooms', 'ppm'],
  super_tenant: ['tenant', 'visitors', 'rooms', 'ppm'],
  vendor:       ['cafeteria', 'vendor'],
  procurement:  ['procurement', 'stock'],
  accounts:     ['procurement'],
  hr:           [],
  // tech: Tech console (saas_one TechDashboard.tsx) handles requests, task manager, meetings, utilities & assets
  tech:         ['visitors', 'rooms', 'diesel', 'electricity', 'water', 'stock', 'checklist', 'ppm', 'assets', 'reports'],
  // it: IT console (saas_one DepartmentConsole.tsx for it) manages assets, requests/tickets, and room booking
  it:           ['assets', 'rooms'],
  // design: Design console (saas_one DepartmentConsole.tsx for design) books rooms and handles requests
  design:       ['rooms'],
};

/** Actual role string → group. */
const ROLE_TO_GROUP: Record<string, RoleGroup> = {
  staff: 'staff', employee: 'staff', maintenance_staff: 'staff', technician: 'staff', helper: 'staff', cleaner: 'staff',
  mst: 'mst', maintenance: 'mst',
  security: 'security', security_guard: 'security', guard: 'security',
  soft_service_manager: 'soft_service', soft_service_supervisor: 'soft_service', soft_service_staff: 'soft_service',
  soft_services: 'soft_service', housekeeping_manager: 'soft_service',
  tenant: 'tenant', tenant_user: 'tenant', client: 'tenant', resident: 'tenant', tenant_admin: 'tenant',
  super_tenant: 'super_tenant',
  vendor: 'vendor', food_vendor: 'vendor',
  procurement: 'procurement', purchase_manager: 'procurement', purchase_executive: 'procurement',
  accounts: 'accounts',
  hr: 'hr', hr_head: 'hr', hr_manager: 'hr', hr_ops: 'hr',
  tech: 'tech',
  it: 'it',
  design: 'design',
};

export function normalizeRole(role: string | null | undefined): string {
  return (role ?? '').toLowerCase().trim().replace(/\s+/g, '_');
}

export function isFullAccessRole(role: string | null | undefined): boolean {
  return FULL_ACCESS_ROLES.includes(normalizeRole(role));
}

/**
 * Modules (first path segments) the role may open, or `null` when the role is
 * unrestricted (full-access or unmapped role — fail open).
 */
export function getRoleModuleSegments(role: string | null | undefined): string[] | null {
  const r = normalizeRole(role);
  if (!r || FULL_ACCESS_ROLES.includes(r)) return null;
  const group = ROLE_TO_GROUP[r];
  if (!group) return null;
  return Array.from(new Set([...ALWAYS_ALLOWED_SEGMENTS, ...ROLE_GROUP_MODULES[group]]));
}

/** First path segment of a nav route / sub-path: 'tenant/requests' → 'tenant'. */
function firstSegment(route: string): string {
  return (route.split('?')[0].split('/').filter(Boolean)[0] ?? '').toLowerCase();
}

/**
 * Can `role` open the property module `route` (relative, e.g. 'stock', 'tenant/requests')?
 * Absolute routes ('/tasks') live outside the property and are always allowed here.
 */
export function isRouteAllowedForRole(route: string, role: string | null | undefined): boolean {
  if (!route || route.startsWith('/')) return true;
  const seg = firstSegment(route);
  if (!seg || seg === 'index') return true;
  if (!KNOWN_MODULE_SEGMENTS.includes(seg)) return true; // unknown → fail open
  const allowed = getRoleModuleSegments(role);
  if (allowed === null) return true;
  return allowed.includes(seg);
}

// ---------------------------------------------------------------------------
// Org-wide (top-level) HR workspace — web DashboardSidebar.tsx:83-97 "HR OPERATIONS".
// These are absolute routes, so isRouteAllowedForRole() lets them through like every
// other absolute route (the server scopes the data). Menus decide visibility with the
// helpers below so the drawer, the landing redirect (app/index.tsx) and the HR screens agree.
// ---------------------------------------------------------------------------

/**
 * Roles that get the HR OPERATIONS navigation and land on /hr.
 * Web: DashboardSidebar.tsx:83 (menu), :202 isHrRole, lib/meetingRooms/creditFreeRoles.ts HR_BOOKING_ROLES,
 * HRTicketsContent.tsx:112 canUseMeetingAssistant (same four roles).
 * NOT included (web sidebar does not switch to the HR menu for them):
 *  - employee_profiles flags is_hr_authority / is_hr_manager_authority / is_director_authority — the sidebar
 *    never reads them (only the ticket APIs do, hr.md §2.1);
 *  - org_super_admin / director — they keep the super-admin console; HR is one item there
 *    ("HR & Grievances" → dashboard?tab=grievance, DashboardSidebar.tsx:525-537).
 */
export const HR_NAV_ROLES: readonly string[] = ['hr', 'hr_head', 'hr_manager', 'hr_ops'];

/** Top-level HR workspace routes (mobile equivalents of web /{org}/hr-tickets?tab=…). */
export const HR_WORKSPACE_ROUTES = {
  requests: '/hr',                       // tab=tickets
  notes: '/hr/notes',                    // tab=notes
  orgTree: '/hr/org-tree',               // tab=tree
  directory: '/hr/directory',            // tab=directory
  reconciliation: '/hr/reconciliation',  // tab=reconciliation
  admin: '/hr/admin',                    // tab=config
  analytics: '/hr/analytics',            // tab=analytics
  tasks: '/tasks',                       // tab=tasks
  meetings: '/meetings?space=hr',        // tab=meeting_assistant (the HR space)
  bookRoom: '/book-room',
} as const;

/**
 * HR routes whose web tab is only offered to org-wide viewers (HRTicketsContent.tsx:107,1380 canViewOrgWide =
 * org super admin or HR). Everyone else only uses /hr (their own requests / "My Grievances").
 */
export const HR_ORG_WIDE_ROUTES: readonly string[] = [
  HR_WORKSPACE_ROUTES.notes,
  HR_WORKSPACE_ROUTES.orgTree,
  HR_WORKSPACE_ROUTES.directory,
  HR_WORKSPACE_ROUTES.reconciliation,
  HR_WORKSPACE_ROUTES.admin,
  HR_WORKSPACE_ROUTES.analytics,
];

export function isHrNavRole(role: string | null | undefined): boolean {
  return HR_NAV_ROLES.includes(normalizeRole(role));
}

/**
 * True when the user's ORGANIZATION membership role is an HR role. This is the one rule for the HR menu and the
 * /hr landing (app/index.tsx, login, OAuth callback, GlobalNavigationDrawer, OrgDrawerHost).
 *
 * Property roles are deliberately ignored: the HR server (saas_mobileApp_server/lib/hr/core.ts buildCaller /
 * resolveHrCaller, which reads only organization_memberships) — like web's HR APIs — grants HR
 * authority only from organization_memberships.role (+ employee_profiles HR flags), so a user whose HR role is only
 * a property role would get the HR menu and then 403s on every HR admin screen. Web lands on HR the same way:
 * login/page.tsx:324,354-364 picks the HR landing from organization_memberships only.
 */
export function hasHrNavRole(
  membership: { org_role?: string | null } | null | undefined,
): boolean {
  if (!membership) return false;
  return isHrNavRole(membership.org_role);
}

/** HR workspace destinations (menu-level screens), path only: '/hr', '/hr/notes', …, '/tasks', '/meetings', '/book-room'. */
export const HR_MENU_LEVEL_PATHS: readonly string[] = Object.values(HR_WORKSPACE_ROUTES).map((r) => r.split('?')[0]);

/** Is `pathname` one of the HR workspace's menu-level screens (a drawer destination, not a detail/create screen)? */
export function isHrMenuLevelPath(pathname: string | null | undefined): boolean {
  const path = (pathname ?? '').split('?')[0].replace(/\/+$/, '') || '/';
  return HR_MENU_LEVEL_PATHS.includes(path);
}

/** Org-wide HR viewer (web canViewOrgWide): HR role or org super admin. */
export function canViewHrOrgWide(roles: Array<string | null | undefined>): boolean {
  return roles.some((r) => {
    const n = normalizeRole(r);
    return isHrNavRole(n) || n === 'org_super_admin' || n === 'master_admin' || n === 'super_admin';
  });
}

/** May a user holding `roles` open the top-level HR route `route`? `/hr` itself is open to everyone. */
export function isHrRouteAllowed(route: string, roles: Array<string | null | undefined>): boolean {
  const path = route.split('?')[0].replace(/\/+$/, '');
  if (!HR_ORG_WIDE_ROUTES.some((r) => path === r || path.startsWith(`${r}/`))) return true;
  return canViewHrOrgWide(roles);
}

/** Tech team navigation role (web UnifiedDashboard.tsx:232-234 TechDashboard). */
export const TECH_NAV_ROLES: readonly string[] = ['tech'];

/** IT team navigation role (web UnifiedDashboard.tsx:238-240 DepartmentConsole department="it"). */
export const IT_NAV_ROLES: readonly string[] = ['it'];

/** Design team navigation role (web UnifiedDashboard.tsx:238-240 DepartmentConsole department="design"). */
export const DESIGN_NAV_ROLES: readonly string[] = ['design'];

/** Department console roles (IT and Design). */
export const DEPARTMENT_CONSOLE_ROLES: readonly string[] = ['it', 'design'];

export function isTechRole(role: string | null | undefined): boolean {
  return TECH_NAV_ROLES.includes(normalizeRole(role));
}

export function isItRole(role: string | null | undefined): boolean {
  return IT_NAV_ROLES.includes(normalizeRole(role));
}

export function isDesignRole(role: string | null | undefined): boolean {
  return DESIGN_NAV_ROLES.includes(normalizeRole(role));
}

export function isDepartmentConsoleRole(role: string | null | undefined): boolean {
  return DEPARTMENT_CONSOLE_ROLES.includes(normalizeRole(role));
}

export function hasTechRole(membership: { org_role?: string | null; properties?: Array<{ role?: string | null }> } | null | undefined): boolean {
  if (!membership) return false;
  if (isTechRole(membership.org_role)) return true;
  return (membership.properties || []).some((p) => isTechRole(p.role));
}

export function hasDepartmentRole(
  dept: 'it' | 'design',
  membership: { org_role?: string | null; properties?: Array<{ role?: string | null }> } | null | undefined
): boolean {
  if (!membership) return false;
  const targetFn = dept === 'it' ? isItRole : isDesignRole;
  if (targetFn(membership.org_role)) return true;
  return (membership.properties || []).some((p) => targetFn(p.role));
}

/** @deprecated kept for existing callers — same as isRouteAllowedForRole. */
export function isRouteAllowedByRole(route: string, role: string): boolean {
  return isRouteAllowedForRole(route, role);
}

/**
 * Filter nav items by the role table. Each item must have a `route` string property.
 */
export function filterNavItemsByRole<T extends { route: string }>(
  items: T[],
  role: string
): T[] {
  return items.filter((item) => isRouteAllowedForRole(item.route, role));
}

/**
 * Combined filter: role table + org/property modules (property feature toggles).
 */
export function filterNavItems<T extends { route: string }>(
  items: T[],
  role: string,
  availableModules?: string[]
): T[] {
  const roleFiltered = filterNavItemsByRole(items, role);
  if (!availableModules || availableModules.length === 0) return roleFiltered;

  return roleFiltered.filter((item) => isRouteEnabled(item.route, availableModules));
}
