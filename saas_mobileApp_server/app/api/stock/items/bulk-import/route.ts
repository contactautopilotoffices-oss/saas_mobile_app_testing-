import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageStock } from "@/lib/authorization";
import { getPropertyStockSource, REQUISITION_LIST_LOCKED_MESSAGE } from "../../_lib/stockSource";

/**
 * POST /api/stock/items/bulk-import
 * Port of web POST /api/properties/[propertyId]/stock/items/bulk-import.
 *
 * Body:
 *   propertyId: string
 *   csvData?: string                  CSV text (same columns as web)
 *   items?: Record<string, unknown>[]  rows already split into fields (mobile manual entry)
 *   mode?: 'validate' | 'import'      default 'import'
 *
 * Like web, duplicate codes reject the whole import: duplicates inside the upload
 * (400) or codes already used at the property (409). Nothing is inserted then.
 */

interface CSVRow {
  name: string;
  item_code?: string;
  category?: string;
  unit?: string;
  quantity?: number;
  min_threshold?: number;
  location?: string;
  description?: string;
  per_unit_cost?: number;
}

interface ValidationError {
  row: number;
  field: string;
  message: string;
}

function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
}

const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/\s+/g, "_");

function parseCSV(csvText: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCSVLine(lines[0]).map(normalizeHeader);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    if (values.every((v) => !v.trim())) continue; // skip empty rows
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      row[header] = (values[idx] || "").trim();
    });
    rows.push(row);
  }
  return { headers, rows };
}

function rowsFromObjects(items: Record<string, unknown>[]): { headers: string[]; rows: Record<string, string>[] } {
  const headers = new Set<string>();
  const rows = items
    .map((item) => {
      const row: Record<string, string> = {};
      for (const [key, value] of Object.entries(item || {})) {
        const header = normalizeHeader(key);
        headers.add(header);
        row[header] = value === null || value === undefined ? "" : String(value).trim();
      }
      return row;
    })
    .filter((row) => Object.values(row).some((v) => v));
  return { headers: [...headers], rows };
}

/** Same rules as web validateRow. */
function validateRow(row: Record<string, string>, rowIndex: number): { item: CSVRow | null; errors: ValidationError[] } {
  const errors: ValidationError[] = [];

  const name = row["item_name"] || row["name"] || "";
  if (!name) errors.push({ row: rowIndex, field: "Item Name", message: "Item name is required" });

  const category = row["category"] || "";
  const unit = row["base_sku_(1_unit)"] || row["base_sku"] || row["unit"] || "units";

  const quantityStr =
    row["current_stock_(single_units)"] || row["current_stock"] || row["quantity"] || row["initial_quantity"] || "0";
  const quantity = parseInt(quantityStr);
  if (quantityStr && quantityStr !== "0" && isNaN(quantity)) {
    errors.push({ row: rowIndex, field: "Current Stock", message: `Invalid stock value: "${quantityStr}"` });
  }
  if (!isNaN(quantity) && quantity < 0) {
    errors.push({ row: rowIndex, field: "Current Stock", message: "Stock cannot be negative" });
  }

  const thresholdStr = row["min_threshold"] || row["threshold"] || "10";
  const threshold = parseInt(thresholdStr);
  if (thresholdStr && thresholdStr !== "10" && isNaN(threshold)) {
    errors.push({ row: rowIndex, field: "min_threshold", message: `Invalid threshold: "${thresholdStr}"` });
  }

  const costStr = row["per_unit_cost"] || row["unit_cost"] || row["cost"] || row["price"] || "0";
  const cost = parseFloat(costStr);
  if (costStr && costStr !== "0" && isNaN(cost)) {
    errors.push({ row: rowIndex, field: "Per Unit Cost", message: `Invalid cost value: "${costStr}"` });
  }
  if (!isNaN(cost) && cost < 0) {
    errors.push({ row: rowIndex, field: "Per Unit Cost", message: "Cost cannot be negative" });
  }

  if (errors.length > 0) return { item: null, errors };

  return {
    item: {
      name,
      item_code: row["item_code"] || row["code"] || "",
      category,
      unit,
      quantity: isNaN(quantity) ? 0 : quantity,
      min_threshold: isNaN(threshold) ? 10 : threshold,
      location: row["location"] || "",
      description: row["description"] || "",
      per_unit_cost: isNaN(cost) ? 0 : cost,
    },
    errors: [],
  };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const user = auth.user;

    const body = await request.json();
    const propertyId = body.propertyId || body.property_id;
    const mode = body.mode === "validate" ? "validate" : "import";
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    if (!(await canManageStock(user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if ((await getPropertyStockSource(propertyId)) === "catalog") {
      return NextResponse.json({ error: REQUISITION_LIST_LOCKED_MESSAGE }, { status: 409 });
    }

    let parsed: { headers: string[]; rows: Record<string, string>[] };
    if (typeof body.csvData === "string") {
      parsed = parseCSV(body.csvData);
    } else if (Array.isArray(body.items)) {
      parsed = rowsFromObjects(body.items);
    } else {
      return NextResponse.json({ error: "csvData (string) or items (array) is required" }, { status: 400 });
    }
    const { headers, rows } = parsed;

    if (rows.length === 0) {
      return NextResponse.json({ error: "CSV file is empty or has no data rows" }, { status: 400 });
    }

    if (!headers.includes("name") && !headers.includes("item_name")) {
      return NextResponse.json({ error: 'CSV must have an "Item Name" column', headers }, { status: 400 });
    }

    const allErrors: ValidationError[] = [];
    const validItems: CSVRow[] = [];
    for (let i = 0; i < rows.length; i++) {
      const { item, errors } = validateRow(rows[i], i + 2); // +2 for 1-indexed + header row
      allErrors.push(...errors);
      if (item) validItems.push(item);
    }

    if (mode === "validate") {
      return NextResponse.json({
        success: true,
        total: rows.length,
        valid: validItems.length,
        invalid: rows.length - validItems.length,
        errors: allErrors,
        preview: validItems.slice(0, 50),
        headers,
      });
    }

    if (validItems.length === 0) {
      return NextResponse.json({ success: false, error: "No valid items to import", errors: allErrors }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: property } = await admin
      .from("properties")
      .select("organization_id, code")
      .eq("id", propertyId)
      .single();
    const orgId = property?.organization_id;
    const propCode = property?.code?.toUpperCase() || "PROP";

    // Duplicate item codes within the upload
    const csvCodes = validItems.filter((i) => i.item_code).map((i) => i.item_code as string);
    const duplicateCsvCodes = csvCodes.filter((code, idx) => csvCodes.indexOf(code) !== idx);
    if (duplicateCsvCodes.length > 0) {
      return NextResponse.json(
        { success: false, error: `Duplicate item codes in CSV: ${[...new Set(duplicateCsvCodes)].join(", ")}` },
        { status: 400 }
      );
    }

    // Item codes already used at this property
    if (csvCodes.length > 0) {
      const { data: existingItems, error: existingError } = await admin
        .from("stock_items")
        .select("item_code")
        .eq("property_id", propertyId)
        .in("item_code", csvCodes);
      if (existingError) return NextResponse.json({ error: existingError.message }, { status: 500 });
      if (existingItems && existingItems.length > 0) {
        const existingCodes = existingItems.map((i) => i.item_code);
        return NextResponse.json(
          { success: false, error: `These item codes already exist: ${existingCodes.join(", ")}`, existingCodes },
          { status: 409 }
        );
      }
    }

    const now = new Date().toISOString();
    const insertRecords = validItems.map((item) => {
      const itemCode = item.item_code || `ITEM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const barcode = `${propCode}-${itemCode}-${Date.now().toString(36).toUpperCase()}`;
      return {
        property_id: propertyId,
        organization_id: orgId,
        item_code: itemCode,
        name: item.name,
        category: item.category || null,
        unit: item.unit || "units",
        quantity: item.quantity ?? 0,
        min_threshold: item.min_threshold ?? 10,
        location: item.location || null,
        description: item.description || null,
        per_unit_cost: item.per_unit_cost ?? 0,
        created_by: user.id,
        barcode,
        barcode_format: "CODE128",
        qr_code_data: { item_code: itemCode, name: item.name, property_id: propertyId, barcode, generated_at: now },
        barcode_generated_at: now,
      };
    });

    const batchSize = 500;
    const insertedItems: any[] = [];
    for (let i = 0; i < insertRecords.length; i += batchSize) {
      const batch = insertRecords.slice(i, i + batchSize);
      const { data: inserted, error: insertError } = await admin.from("stock_items").insert(batch).select();
      if (insertError) {
        return NextResponse.json(
          {
            success: false,
            error: `Insert failed at batch ${Math.floor(i / batchSize) + 1}: ${insertError.message}`,
            imported: insertedItems.length,
            total: validItems.length,
          },
          { status: 500 }
        );
      }
      if (inserted) insertedItems.push(...inserted);
    }

    const movements = insertedItems
      .filter((item) => item.quantity > 0)
      .map((item) => ({
        item_id: item.id,
        property_id: propertyId,
        organization_id: orgId,
        action: "initial",
        quantity_change: item.quantity,
        quantity_before: 0,
        quantity_after: item.quantity,
        user_id: user.id,
        notes: "Initial stock entry (bulk import)",
      }));
    for (let i = 0; i < movements.length; i += batchSize) {
      await admin.from("stock_movements").insert(movements.slice(i, i + batchSize));
    }

    return NextResponse.json(
      {
        success: true,
        total: rows.length,
        imported: insertedItems.length,
        skipped: rows.length - validItems.length,
        errors: allErrors,
        items: insertedItems,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[saas-mobile-server] stock bulk-import POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
