import { isInternalPropertyMember } from "@/lib/authorization";

/**
 * Who may run diesel manage actions (generators, fuel costs / DG tariffs, reading deletes) on a property.
 *
 * Web diesel routes use guardProperty, not a role list: saas_one
 * app/api/properties/[propertyId]/generators/route.ts:11,34,94, dg-tariffs/route.ts:16,95,169 and
 * diesel-readings/route.ts:284 (DELETE). guardProperty = master admin or any internal
 * (not tenant / vendor / client) member of the property or its organisation
 * (saas_one backend/lib/auth/callerAccess.ts:14-17, 147-186).
 */
export async function canManageDiesel(userId: string, propertyId: string): Promise<boolean> {
  return isInternalPropertyMember(userId, propertyId);
}
