// @ts-nocheck
/**
 * Create Payment Sheet for Approval — mobile port of web saas_one
 * frontend/components/accounts/PaymentSheetBuilderModal.tsx.
 *
 *   <PaymentSheetBuilderSheet visible={open} onClose={() => setOpen(false)} orgId={orgId} onCreated={reload} />
 *
 * Same flow as web:
 *  - On open: title "Payment Batch — <date>", department Mixed, notes cleared, POs from
 *    GET /api/accounts/pos?tab=to_align&page=1&page_size=100.
 *  - Step 1 "Select from Zoho POs": search (PO number / vendor) + department filter (Capex/Opex);
 *    tapping a PO adds a row with request = pending_amount || po_amount, GST hold 0, TDS 0,
 *    net = request, payment date today; tapping again removes it.
 *  - Step 3 "Review Payment Sheet": edit Request / GST Hold / TDS (net = max(0, req − gst − tds))
 *    and Remarks, remove rows, batch totals, Export CSV (14-column file, shared via the OS sheet).
 *  - Submit: POST /api/accounts/sheets { org_id, title || 'Payment Batch', department, notes, items };
 *    disabled with no rows; server error shown inline; on success onCreated(sheetId) + close.
 *
 * Not on mobile: step 2 "Upload Excel / CSV" (POST /api/accounts/sheets/import-parse needs
 * xlsx / papaparse, which the mobile server does not have) — the step shows a web-app note.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import { Sheet, Btn, Chip, Field, Banner, usePalette, toneText, DANGER, WARN, SUCCESS } from '@/components/procurement/CatalogUi';
import { inr } from '@/services/accounts/roles';
import { createPaymentSheet, fetchToAlignPos, type SheetRow } from '@/services/financeSheetsService';

interface Props {
  visible: boolean;
  onClose(): void;
  orgId: string;
  onCreated(sheetId?: string): void;
}

type Mode = 'zoho' | 'upload' | 'sheet';
type Dept = 'Capex' | 'Opex' | 'Mixed';

const DEPT_OPTIONS: { value: Dept; label: string }[] = [
  { value: 'Mixed', label: 'Mixed (Capex & Opex)' },
  { value: 'Capex', label: 'Capex Only' },
  { value: 'Opex', label: 'Opex Only' },
];

const todayYmd = () => new Date().toISOString().split('T')[0];

export default function PaymentSheetBuilderSheet({ visible, onClose, orgId: propOrgId, onCreated }: Props) {
  const { membership, user } = useAuth();
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const effectiveOrgId =
    propOrgId ||
    membership?.org_id ||
    (user?.user_metadata?.organization_id as string | undefined);

  const [mode, setMode] = useState<Mode>('zoho');
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState<Dept>('Mixed');
  const [notes, setNotes] = useState('');

  const [zohoPos, setZohoPos] = useState<any[]>([]);
  const [loadingZoho, setLoadingZoho] = useState(false);
  const [zohoSearch, setZohoSearch] = useState('');
  const [zohoDeptFilter, setZohoDeptFilter] = useState('');
  const [selectedPoIds, setSelectedPoIds] = useState<Set<string>>(new Set());

  const [rows, setRows] = useState<SheetRow[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Initial setup on open
  useEffect(() => {
    if (!visible) return;
    const dateStr = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    setTitle(`Payment Batch — ${dateStr}`);
    setNotes('');
    setRows([]);
    setSelectedPoIds(new Set());
    setSubmitError(null);
    setMode('zoho');

    let alive = true;
    setLoadingZoho(true);
    fetchToAlignPos(effectiveOrgId)
      .then((pos) => alive && setZohoPos(pos))
      .catch(() => alive && setZohoPos([]))
      .finally(() => alive && setLoadingZoho(false));
    return () => {
      alive = false;
    };
  }, [visible, effectiveOrgId]);

  const handleToggleZohoPo = (po: any) => {
    haptics.select();
    const nextSelected = new Set(selectedPoIds);
    if (nextSelected.has(po.id)) {
      nextSelected.delete(po.id);
      setRows((prev) => prev.filter((r) => r.po_id !== po.id));
    } else {
      nextSelected.add(po.id);
      const reqAmt = Number(po.pending_amount || po.po_amount || 0);
      const newRow: SheetRow = {
        id: Crypto.randomUUID(),
        po_id: po.id,
        department: po.department || department || 'Capex',
        vendor_name: po.vendor_name || 'Vendor',
        category: po.category || 'General',
        site_name: po.project_name || '',
        po_number: po.po_number || '',
        total_po_amount: Number(po.po_amount || 0),
        request_amount: reqAmt,
        gst_hold: 0,
        tds: 0,
        net_payable_amount: reqAmt,
        payment_date: todayYmd(),
        remarks: '',
      };
      setRows((prev) => [...prev, newRow]);
    }
    setSelectedPoIds(nextSelected);
  };

  const handleUpdateRow = (id: string, field: keyof SheetRow, value: any) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const updated = { ...row, [field]: value };
        if (field === 'request_amount' || field === 'gst_hold' || field === 'tds') {
          const req = Number(updated.request_amount) || 0;
          const gst = Number(updated.gst_hold) || 0;
          const tds = Number(updated.tds) || 0;
          updated.net_payable_amount = Math.max(0, req - gst - tds);
        }
        return updated;
      })
    );
  };

  const handleRemoveRow = (id: string, poId?: string) => {
    haptics.select();
    setRows((prev) => prev.filter((r) => r.id !== id));
    if (poId) {
      setSelectedPoIds((prev) => {
        const next = new Set(prev);
        next.delete(poId);
        return next;
      });
    }
  };

  const summary = useMemo(() => {
    const totalPoAmount = rows.reduce((acc, r) => acc + Number(r.total_po_amount || 0), 0);
    const totalRequest = rows.reduce((acc, r) => acc + Number(r.request_amount || 0), 0);
    const totalGst = rows.reduce((acc, r) => acc + Number(r.gst_hold || 0), 0);
    const totalTds = rows.reduce((acc, r) => acc + Number(r.tds || 0), 0);
    const totalNet = rows.reduce((acc, r) => acc + Number(r.net_payable_amount || 0), 0);
    return { totalPos: rows.length, totalPoAmount, totalRequest, totalGst, totalTds, totalNet };
  }, [rows]);

  const handleSubmit = async () => {
    if (rows.length === 0 || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const data = await createPaymentSheet({
        org_id: effectiveOrgId,
        title: title || 'Payment Batch',
        department,
        notes,
        items: rows,
      });
      toast.success('Payment sheet submitted for approval');
      onCreated?.(data?.sheet?.id);
      onClose();
    } catch (e) {
      setSubmitError(friendlyError(e, 'Failed to submit payment sheet'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Export current sheet line items as a CSV (same columns as web), shared via the OS sheet.
  const handleExportCsv = async () => {
    if (rows.length === 0) return;
    const headers = [
      '#', 'Department', 'Vendor Name', 'Category', 'Site',
      'PO Number', 'Total PO Amount', 'Request Amount', 'GST Hold', 'TDS',
      'Net Payable Amount', 'Payment Date', 'UTR Number', 'Remarks',
    ];
    const escapeVal = (val: any) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) return `"${str.replace(/"/g, '""')}"`;
      return str;
    };
    const lines = [
      headers.join(','),
      ...rows.map((r, idx) =>
        [
          idx + 1,
          escapeVal(r.department),
          escapeVal(r.vendor_name),
          escapeVal(r.category),
          escapeVal(r.site_name),
          escapeVal(r.po_number),
          r.total_po_amount || 0,
          r.request_amount || 0,
          r.gst_hold || 0,
          r.tds || 0,
          r.net_payable_amount || 0,
          escapeVal(r.payment_date),
          escapeVal(r.utr_no || ''),
          escapeVal(r.remarks || ''),
        ].join(',')
      ),
    ];
    const fileName = `${(title || 'Payment_Sheet').replace(/[^a-zA-Z0-9_-]/g, '_')}_${todayYmd()}.csv`;
    try {
      const uri = `${FileSystem.cacheDirectory}${fileName}`;
      await FileSystem.writeAsStringAsync(uri, lines.join('\n'), { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: fileName, UTI: 'public.comma-separated-values-text' });
      } else {
        toast.success('Saved', `Saved as ${fileName}`);
      }
    } catch (e) {
      toast.fromError(e, 'Could not export the sheet.');
    }
  };

  const q = zohoSearch.toLowerCase();
  const filteredZohoPos = zohoPos.filter((po) => {
    const matchSearch =
      (po.po_number || '').toLowerCase().includes(q) || (po.vendor_name || '').toLowerCase().includes(q);
    const matchDept = !zohoDeptFilter || po.department === zohoDeptFilter;
    return matchSearch && matchDept;
  });

  const showSheet = mode === 'sheet' || rows.length > 0;

  return (
    <Sheet
      visible={visible}
      onClose={submitting ? () => {} : onClose}
      title="Create Payment Sheet for Approval"
      subtitle="Pre-aligns in Accounts in parallel while notifying the Approver"
      footer={
        <>
          <Btn label="Cancel" outline color={p.subtext} onPress={onClose} disabled={submitting} style={{ flex: 1 }} />
          <Btn
            label="Submit for Approval & Pre-Alignment"
            color={primary}
            onPress={handleSubmit}
            loading={submitting}
            disabled={rows.length === 0}
            style={{ flex: 2 }}
          />
        </>
      }
    >
      {/* Batch meta */}
      <Field label="Batch Title / Description" value={title} onChangeText={setTitle} placeholder="e.g., Capex Acoustic & Electrical Batch - Oct 2026" />
      <Text style={[s.label, { color: p.subtext }]}>DEPARTMENT</Text>
      <View style={s.wrap}>
        {DEPT_OPTIONS.map((o) => (
          <Chip key={o.value} label={o.label} small active={department === o.value} color={primary} onPress={() => setDepartment(o.value)} />
        ))}
      </View>

      {/* Mode selector */}
      <View style={[s.modeBar, { backgroundColor: p.input }]}>
        {[
          { key: 'zoho', label: `1. Zoho POs (${filteredZohoPos.length})` },
          { key: 'upload', label: '2. Upload' },
          { key: 'sheet', label: `3. Review (${rows.length})` },
        ].map((m) => {
          const active = mode === m.key;
          return (
            <TouchableOpacity
              key={m.key}
              onPress={() => {
                haptics.select();
                setMode(m.key as Mode);
              }}
              style={[s.modeBtn, active && { backgroundColor: p.card }]}
              activeOpacity={0.85}
            >
              <Text style={[s.modeText, { color: active ? toneText(primary, p.isDark) : p.subtext }]} numberOfLines={1}>
                {m.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {rows.length > 0 && (
        <TouchableOpacity
          onPress={() => setMode(mode === 'sheet' ? 'zoho' : 'sheet')}
          style={[s.addedBanner, { borderColor: SUCCESS + '55', backgroundColor: SUCCESS + '14' }]}
          activeOpacity={0.85}
        >
          <Text style={[s.bannerText, { color: toneText(SUCCESS, p.isDark) }]}>
            {rows.length} {rows.length === 1 ? 'PO' : 'POs'} added ({inr(summary.totalNet)})
          </Text>
          <Text style={[s.bannerLink, { color: toneText(SUCCESS, p.isDark) }]}>
            {mode === 'sheet' ? '← Add More POs' : 'View Sheet →'}
          </Text>
        </TouchableOpacity>
      )}

      {/* MODE 1: ZOHO PO SELECTION */}
      {mode === 'zoho' && (
        <View>
          <View style={[s.search, { backgroundColor: p.input, borderColor: p.border }]}>
            <Ionicons name="search" size={15} color={p.muted} />
            <TextInput
              value={zohoSearch}
              onChangeText={setZohoSearch}
              placeholder="Search PO number or vendor..."
              placeholderTextColor={p.muted}
              style={[s.searchInput, { color: p.text }]}
            />
          </View>
          <View style={s.wrap}>
            {[
              { v: '', l: 'All Departments' },
              { v: 'Capex', l: 'Capex' },
              { v: 'Opex', l: 'Opex' },
            ].map((o) => (
              <Chip key={o.v || 'all'} label={o.l} small active={zohoDeptFilter === o.v} color={primary} onPress={() => setZohoDeptFilter(o.v)} />
            ))}
          </View>

          {loadingZoho ? (
            <View style={s.centerBox}>
              <ActivityIndicator color={primary} />
              <Text style={[s.small, { color: p.muted, marginTop: 8 }]}>Loading synced Zoho POs...</Text>
            </View>
          ) : filteredZohoPos.length === 0 ? (
            <View style={s.centerBox}>
              <Text style={[s.small, { color: p.muted }]}>No pending Zoho purchase orders found</Text>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {filteredZohoPos.map((po) => {
                const isSelected = selectedPoIds.has(po.id);
                return (
                  <TouchableOpacity
                    key={po.id}
                    onPress={() => handleToggleZohoPo(po)}
                    activeOpacity={0.85}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    style={[
                      s.poCard,
                      {
                        backgroundColor: isSelected ? primary + '1A' : p.card,
                        borderColor: isSelected ? primary : p.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={isSelected ? 'checkbox' : 'square-outline'}
                      size={20}
                      color={isSelected ? toneText(primary, p.isDark) : p.muted}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={s.rowBetween}>
                        <Text style={[s.bold, { color: p.text, flexShrink: 1 }]} numberOfLines={1}>
                          {po.po_number}
                        </Text>
                        <View style={[s.tag, { backgroundColor: p.input }]}>
                          <Text style={[s.tagText, { color: p.subtext }]}>{po.department || 'Capex'}</Text>
                        </View>
                      </View>
                      <Text style={[s.small, { color: p.subtext }]} numberOfLines={1}>
                        {po.vendor_name || '—'}
                      </Text>
                      <Text style={[s.tiny, { color: p.muted }]} numberOfLines={1}>
                        Site: {po.project_name || '—'}
                      </Text>
                      <View style={[s.rowBetween, { marginTop: 4 }]}>
                        <Text style={[s.tiny, { color: p.subtext }]}>PO Amount {inr(po.po_amount)}</Text>
                        <Text style={[s.bold, { color: toneText(primary, p.isDark) }]}>
                          Pending {inr(po.pending_amount || po.po_amount)}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {rows.length > 0 && (
            <View style={[s.selBanner, { borderColor: SUCCESS + '55', backgroundColor: SUCCESS + '14' }]}>
              <Ionicons name="checkmark-circle" size={16} color={toneText(SUCCESS, p.isDark)} />
              <Text style={[s.bold, { color: p.text, flex: 1, fontSize: 12 }]}>
                {rows.length} POs selected for this sheet · Net: {inr(summary.totalNet)}
              </Text>
              <Btn label={`View & Edit (${rows.length})`} color={primary} onPress={() => setMode('sheet')} style={{ paddingVertical: 8 }} />
            </View>
          )}
        </View>
      )}

      {/* MODE 2: spreadsheet import — web only */}
      {mode === 'upload' && (
        <View style={[s.uploadBox, { borderColor: p.border, backgroundColor: p.input }]}>
          <Ionicons name="cloud-upload-outline" size={28} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 8, textAlign: 'center' }]}>
            Excel / CSV import is available on the web app
          </Text>
          <Text style={[s.tiny, { color: p.muted, marginTop: 4, textAlign: 'center' }]}>
            Upload the standard 13-column payment sheet from the web Payment Tracker, or pick POs from step 1 here.
          </Text>
        </View>
      )}

      {/* MODE 3: PAYMENT SHEET */}
      {showSheet && (
        <View style={[mode !== 'sheet' && { marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: p.border }]}>
          <View style={[s.rowBetween, { marginBottom: 4 }]}>
            <Text style={[s.sectionTitle, { color: p.text }]}>Payment Sheet Line Items ({rows.length})</Text>
            {mode === 'sheet' && (
              <TouchableOpacity onPress={() => setMode('zoho')} style={s.linkBtn}>
                <Ionicons name="add" size={14} color={toneText(primary, p.isDark)} />
                <Text style={[s.linkText, { color: toneText(primary, p.isDark) }]}>Add More Zoho POs</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={[s.tiny, { color: p.muted, marginBottom: 10 }]}>
            Editable Request amounts, GST Hold, TDS, and Remarks
          </Text>

          {rows.length === 0 ? (
            <View style={[s.uploadBox, { borderColor: p.border }]}>
              <Ionicons name="document-text-outline" size={28} color={p.muted} />
              <Text style={[s.bold, { color: p.subtext, marginTop: 8 }]}>No purchase orders in this sheet yet.</Text>
              <Text style={[s.tiny, { color: p.muted, marginTop: 2, textAlign: 'center' }]}>
                Select pending POs from step 1.
              </Text>
              <Btn
                label={`Browse Zoho POs (${filteredZohoPos.length} Available)`}
                color={primary}
                onPress={() => setMode('zoho')}
                style={{ marginTop: 10 }}
              />
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {rows.map((row, idx) => (
                <View key={row.id} style={[s.lineCard, { backgroundColor: p.card, borderColor: p.border }]}>
                  <View style={s.rowBetween}>
                    <Text style={[s.bold, { color: toneText(primary, p.isDark), flexShrink: 1 }]} numberOfLines={1}>
                      {idx + 1}. {row.po_number}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleRemoveRow(row.id, row.po_id)}
                      accessibilityLabel="Remove row"
                      hitSlop={10}
                    >
                      <Ionicons name="trash-outline" size={17} color={toneText(DANGER, p.isDark)} />
                    </TouchableOpacity>
                  </View>
                  <Text style={[s.small, { fontFamily: 'Urbanist-Bold', color: p.text }]} numberOfLines={1}>
                    {row.vendor_name}
                  </Text>
                  <Text style={[s.tiny, { color: p.muted }]} numberOfLines={1}>
                    {row.department} · {row.category} · {row.site_name || '—'}
                  </Text>
                  <Text style={[s.tiny, { color: p.subtext, marginTop: 2 }]}>Total PO {inr(row.total_po_amount)}</Text>

                  <View style={s.numRow}>
                    <NumInput label="Request Amt" value={row.request_amount} onChange={(v) => handleUpdateRow(row.id, 'request_amount', v)} bold />
                    <NumInput label="GST Hold" value={row.gst_hold} onChange={(v) => handleUpdateRow(row.id, 'gst_hold', v)} />
                    <NumInput label="TDS" value={row.tds} onChange={(v) => handleUpdateRow(row.id, 'tds', v)} />
                  </View>
                  <TextInput
                    defaultValue={row.remarks || ''}
                    placeholder="Notes / UTR"
                    placeholderTextColor={p.muted}
                    onChangeText={(t) => handleUpdateRow(row.id, 'remarks', t)}
                    style={[s.inlineInput, { backgroundColor: p.input, borderColor: p.border, color: p.text, marginTop: 8 }]}
                  />
                  <View style={[s.rowBetween, { marginTop: 8 }]}>
                    <Text style={[s.tiny, { color: p.subtext }]}>Net Payable</Text>
                    <Text style={[s.bold, { color: toneText(SUCCESS, p.isDark) }]}>{inr(row.net_payable_amount)}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          {rows.length > 0 && (
            <View style={[s.totals, { backgroundColor: p.input, borderColor: p.border }]}>
              <TotalCell label="Total PO Value" value={inr(summary.totalPoAmount)} />
              <TotalCell label="Total Requested" value={inr(summary.totalRequest)} />
              <TotalCell label="Deductions (GST + TDS)" value={`-${inr(summary.totalGst + summary.totalTds)}`} color={WARN} />
              <TotalCell label="NET PAYABLE DISBURSEMENT" value={inr(summary.totalNet)} color={SUCCESS} strong />
            </View>
          )}

          {rows.length > 0 && (
            <Btn label="Export CSV" icon="download-outline" outline color={primary} onPress={handleExportCsv} style={{ marginTop: 10 }} />
          )}
        </View>
      )}

      {submitError ? <View style={{ marginTop: 12 }}><Banner text={submitError} /></View> : null}

      {rows.length > 0 && (
        <Text style={[s.tiny, { color: p.subtext, marginTop: 12 }]}>
          Net: <Text style={{ fontFamily: 'Urbanist-Bold' }}>{inr(summary.totalNet)}</Text> across {rows.length} PO lines
        </Text>
      )}
    </Sheet>
  );
}

/** Uncontrolled numeric cell — keeps "12." while typing; the row stores parseFloat || 0 like web. */
function NumInput({ label, value, onChange, bold }: { label: string; value: number; onChange: (v: number) => void; bold?: boolean }) {
  const p = usePalette();
  return (
    <View style={{ flex: 1 }}>
      <Text style={[s.cellLabel, { color: p.muted }]}>{label}</Text>
      <TextInput
        defaultValue={String(value ?? 0)}
        keyboardType="decimal-pad"
        selectTextOnFocus
        onChangeText={(t) => onChange(parseFloat(t) || 0)}
        style={[
          s.inlineInput,
          { backgroundColor: p.input, borderColor: p.border, color: p.text, textAlign: 'right', fontWeight: bold ? '800' : '500' },
        ]}
      />
    </View>
  );
}

function TotalCell({ label, value, color, strong }: { label: string; value: string; color?: string; strong?: boolean }) {
  const p = usePalette();
  return (
    <View style={{ width: '50%', paddingVertical: 6, paddingRight: 6 }}>
      <Text style={[s.tiny, { color: color ? toneText(color, p.isDark) : p.muted, fontWeight: strong ? '800' : '500' }]}>{label}</Text>
      <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: strong ? 15 : 13, color: color ? toneText(color, p.isDark) : p.text }}>
        {value}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  modeBar: { flexDirection: 'row', borderRadius: 12, padding: 3, marginTop: 6, marginBottom: 10 },
  modeBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  modeText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  addedBanner: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 10, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  bannerText: { fontFamily: 'Urbanist-Bold', fontSize: 12, flexShrink: 1 },
  bannerLink: { fontFamily: 'Urbanist-Bold', fontSize: 12, textDecorationLine: 'underline' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, marginBottom: 8 },
  searchInput: { flex: 1, paddingVertical: 9, fontFamily: 'Urbanist-Regular', fontSize: 13 },
  centerBox: { alignItems: 'center', paddingVertical: 36 },
  poCard: { flexDirection: 'row', gap: 10, borderWidth: 1, borderRadius: 12, padding: 11 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  tagText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  selBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 12 },
  uploadBox: { alignItems: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 16, padding: 22 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', flexShrink: 1 },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  linkText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  lineCard: { borderWidth: 1, borderRadius: 12, padding: 12 },
  numRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  cellLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, marginBottom: 3 },
  inlineInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 7, fontFamily: 'Urbanist-Regular', fontSize: 13 },
  totals: { flexDirection: 'row', flexWrap: 'wrap', borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 12 },
  bold: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
});
