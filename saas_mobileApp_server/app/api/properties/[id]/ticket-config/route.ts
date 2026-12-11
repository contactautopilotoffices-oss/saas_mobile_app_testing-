import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

/**
 * Port of web app/api/properties/[propertyId]/ticket-config/route.ts.
 * GET  -> the property's skill groups and active issue categories.
 * POST -> seed (upsert) the default skill groups and issue categories.
 * Web runs both with no auth check on the admin client; here GET needs property access
 * and POST needs canManageProperty.
 */

// Same defaults as web
const DEFAULT_SKILL_GROUPS = [
  { code: "technical", name: "MST (Technical)", description: "Technical maintenance staff", is_manual_assign: false },
  { code: "plumbing", name: "MST (Plumbing)", description: "Plumbing maintenance staff", is_manual_assign: false },
  { code: "soft_services", name: "Soft Services", description: "Soft services staff", is_manual_assign: false },
  { code: "vendor", name: "Vendor", description: "External vendor (manual escalation)", is_manual_assign: true },
];

const DEFAULT_ISSUE_CATEGORIES = [
  // MST Technical
  { code: "ac_breakdown", name: "AC Breakdown", skill_group: "technical", sla_hours: 4, priority: "high", icon: "Snowflake" },
  { code: "power_outage", name: "Power Outage", skill_group: "technical", sla_hours: 2, priority: "urgent", icon: "Zap" },
  { code: "wifi_down", name: "Wi-Fi Down", skill_group: "technical", sla_hours: 4, priority: "high", icon: "Wifi" },
  { code: "lighting_issue", name: "Lighting Issue", skill_group: "technical", sla_hours: 8, priority: "medium", icon: "Lightbulb" },
  { code: "dg_issue", name: "DG Issue", skill_group: "technical", sla_hours: 2, priority: "urgent", icon: "Fuel" },

  // MST Plumbing
  { code: "water_leakage", name: "Water Leakage", skill_group: "plumbing", sla_hours: 2, priority: "urgent", icon: "Droplets" },
  { code: "no_water_supply", name: "No Water Supply", skill_group: "plumbing", sla_hours: 2, priority: "urgent", icon: "Droplet" },
  { code: "washroom_hygiene", name: "Washroom Hygiene", skill_group: "plumbing", sla_hours: 4, priority: "high", icon: "Bath" },

  // Soft Services
  { code: "chair_broken", name: "Chair Broken", skill_group: "soft_services", sla_hours: 24, priority: "low", icon: "Armchair" },
  { code: "desk_alignment", name: "Desk Alignment", skill_group: "soft_services", sla_hours: 24, priority: "low", icon: "Table" },
  { code: "deep_cleaning", name: "Deep Cleaning", skill_group: "soft_services", sla_hours: 48, priority: "low", icon: "SprayCan" },
  { code: "cleaning_required", name: "Cleaning Required", skill_group: "soft_services", sla_hours: 24, priority: "low", icon: "Brush" },

  // Vendor (Manual Assignment)
  { code: "lift_breakdown", name: "Lift Breakdown", skill_group: "vendor", sla_hours: 4, priority: "urgent", icon: "Building2" },
  { code: "stuck_lift", name: "Stuck Lift", skill_group: "vendor", sla_hours: 1, priority: "urgent", icon: "AlertTriangle" },
  { code: "fire_alarm", name: "Fire Alarm", skill_group: "vendor", sla_hours: 1, priority: "urgent", icon: "Flame" },
  { code: "wall_painting", name: "Wall Painting", skill_group: "vendor", sla_hours: 72, priority: "low", icon: "Paintbrush" },
];

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const { id: propertyId } = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const supabase = createAdminClient();

    const { data: skillGroups, error: sgError } = await supabase
      .from("skill_groups")
      .select("*")
      .eq("property_id", propertyId)
      .order("name");

    if (sgError) {
      return NextResponse.json({ error: "Failed to fetch skill groups" }, { status: 500 });
    }

    const { data: categories, error: catError } = await supabase
      .from("issue_categories")
      .select(`
        *,
        skill_group:skill_groups(id, code, name, is_manual_assign)
      `)
      .eq("property_id", propertyId)
      .eq("is_active", true)
      .order("name");

    if (catError) {
      return NextResponse.json({ error: "Failed to fetch issue categories" }, { status: 500 });
    }

    // can_manage tells the app whether to offer the seed action (POST below)
    const can_manage = await canManageProperty(auth.user.id, propertyId);

    return NextResponse.json({
      skill_groups: skillGroups || [],
      issue_categories: categories || [],
      can_manage,
    });
  } catch (error) {
    console.error("[GET /api/properties/:id/ticket-config] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const { id: propertyId } = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const supabase = createAdminClient();

    // 1. Skill groups
    const skillGroupsToInsert = DEFAULT_SKILL_GROUPS.map((sg) => ({
      property_id: propertyId,
      code: sg.code,
      name: sg.name,
      description: sg.description,
      is_manual_assign: sg.is_manual_assign,
    }));

    const { data: skillGroups, error: sgError } = await supabase
      .from("skill_groups")
      .upsert(skillGroupsToInsert, { onConflict: "property_id,code" })
      .select();

    if (sgError) {
      console.error("[POST /api/properties/:id/ticket-config] skill groups error:", sgError);
      return NextResponse.json({ error: "Failed to create skill groups" }, { status: 500 });
    }

    // 2. code -> id map
    const skillGroupMap: Record<string, string> = {};
    skillGroups?.forEach((sg: any) => {
      skillGroupMap[sg.code] = sg.id;
    });

    // 3. Issue categories
    const categoriesToInsert = DEFAULT_ISSUE_CATEGORIES.map((cat) => ({
      property_id: propertyId,
      code: cat.code,
      name: cat.name,
      skill_group_id: skillGroupMap[cat.skill_group],
      sla_hours: cat.sla_hours,
      priority: cat.priority,
      icon: cat.icon,
    }));

    const { data: categories, error: catError } = await supabase
      .from("issue_categories")
      .upsert(categoriesToInsert, { onConflict: "property_id,code" })
      .select();

    if (catError) {
      console.error("[POST /api/properties/:id/ticket-config] categories error:", catError);
      return NextResponse.json({ error: "Failed to create issue categories" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: "Skill groups and issue categories seeded successfully",
      data: {
        skill_groups: skillGroups,
        issue_categories: categories,
      },
    });
  } catch (error) {
    console.error("[POST /api/properties/:id/ticket-config] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
