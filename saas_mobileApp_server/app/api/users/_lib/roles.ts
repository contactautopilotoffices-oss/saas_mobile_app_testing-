// Role lists copied from web (keep in sync):
//   CREATE_ALLOWED_ROLES      saas_one/app/api/users/create/route.ts (ALLOWED_ROLES)
//   UPDATE_ORG_LEVEL_ROLES    saas_one/app/api/users/update-role/route.ts (ORG_LEVEL_ROLES)
//   UPDATE_PROPERTY_LEVEL_ROLES saas_one/app/api/users/update-role/route.ts (PROPERTY_LEVEL_ROLES)
//   PROPERTY_ROLE_OPTIONS / ORG_ROLE_OPTIONS  saas_one/frontend/components/dashboard/UserDirectory.tsx (roleOptions)
//   ASSIGN_PROPERTY_ROLE_OPTIONS  UserDirectory.tsx property-assignment modal
// Folders starting with "_" are private in the Next.js app router, so this is not a route.

export const CREATE_ALLOWED_ROLES = [
  "master_admin", "org_super_admin", "ops_super_admin", "property_admin",
  "staff", "mst", "tenant", "procurement", "accounts", "vendor", "super_tenant",
  "hr", "hr_head", "security", "soft_service_staff", "soft_service_supervisor", "soft_service_manager", "tech", "it", "design",
  // web 54fbcddd (bd_rep, bd_admin); it / design from web 30096491-era create route
  "bd_rep", "bd_admin",
] as const;

export const UPDATE_ORG_LEVEL_ROLES = [
  "org_super_admin", "super_tenant", "ops_super_admin", "procurement", "finance", "accounts",
  "hr", "hr_head", "bd_admin", "bd_super_admin", "bd_rep", "sales", "sales_executive", "admin", "owner", "tech", "it", "design",
];

export const UPDATE_PROPERTY_LEVEL_ROLES = [
  "property_admin", "staff", "mst", "security", "soft_service_manager", "soft_service_supervisor",
  "tenant", "super_tenant", "vendor", "finance", "procurement",
];

/** Roles the web directory offers when it is scoped to one property. */
export const PROPERTY_ROLE_OPTIONS = [
  "property_admin", "tenant", "staff", "mst", "security",
  "soft_service_manager", "soft_service_supervisor", "vendor", "procurement",
];

/** Roles the web directory offers in the organization-wide view. */
export const ORG_ROLE_OPTIONS = [
  "org_super_admin", "ops_super_admin", "hr_head", "hr", "property_admin", "tenant", "super_tenant",
  "staff", "mst", "security", "soft_service_manager", "soft_service_supervisor", "procurement",
  "accounts", "tech", "it", "design", "sales", "bd_rep", "vendor",
];

/** Roles offered by the web "Assign Property" modal. */
export const ASSIGN_PROPERTY_ROLE_OPTIONS = [
  "property_admin", "tenant", "staff", "mst", "security", "soft_service_manager",
];

/** Every role update-role accepts (anything the web directory can submit). */
export const UPDATE_ALLOWED_ROLES = new Set<string>([
  ...ORG_ROLE_OPTIONS,
  ...PROPERTY_ROLE_OPTIONS,
  ...UPDATE_ORG_LEVEL_ROLES,
  ...UPDATE_PROPERTY_LEVEL_ROLES,
  "soft_service_staff",
]);

/** Skill codes per role (web InviteMemberModal / UserDirectory SKILL_OPTIONS). */
export const RESOLVER_SKILLS: Record<string, string[]> = {
  mst: ["technical", "plumbing", "vendor"],
  staff: ["soft_services", "technical"],
  // Owner 2026-11-16 (web 196be13a): a supervisor resolves soft-service work only (no `technical`, unlike staff).
  soft_service_supervisor: ["soft_services"],
};
