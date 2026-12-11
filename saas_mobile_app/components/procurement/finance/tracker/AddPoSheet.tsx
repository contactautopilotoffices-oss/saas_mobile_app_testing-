/**
 * Add / Import PO — port of web components/accounts/AddPoModal.tsx.
 * "Add one": PO number (required), amount, vendor, department (Capex / Opex), category,
 * site / project, PO date → POST /api/accounts/pos. "Import CSV": pick a .csv, parse it with
 * the header row (web Papa.parse header + skipEmptyLines) and POST { rows }. The template is
 * written to the cache and shared (web downloads it).
 *
 *   <AddPoSheet visible={showAdd} orgId={orgId} onClose={...} onDone={...} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { Sheet, Field, Btn, Chip, toneText } from '@/components/procurement/CatalogUi';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { addPo, importPos } from '@/services/accountsService';
import { toast } from '@/lib/toast';
import { useTrackerTheme, ChoiceField, OptionalDateField, parseCsv, shareCsv, EMERALD } from './TrackerUi';

const EMPTY = { po_number: '', vendor_name: '', po_amount: '', department: '', project_name: '', category: '', po_date: '' };

const TEMPLATE = [
  'PO No,Vendor Name,Amount,Status,Department,Project Name,Category,po_date',
  'PO-25/26-1001,ABC Engineering Pvt Ltd,125000,Open,Opex,SS Plaza,HVAC Maintenance,2026-04-15',
  'PO-25/26-1002,XYZ Electricals,48500,Approved,Capex,Cyber City,Electrical Works,2026-04-18',
].join('\n');

export default function AddPoSheet({ visible, orgId, onClose, onDone }: { visible: boolean; orgId?: string; onClose: () => void; onDone: () => void }) {
  const t = useTrackerTheme();
  const [mode, setMode] = useState<'manual' | 'import'>('manual');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [f, setF] = useState<Record<string, string>>(EMPTY);
  const set = (k: string, v: string) => setF((prev) => ({ ...prev, [k]: v }));

  // A fresh form each time it opens (web mounts the modal anew).
  useEffect(() => {
    if (visible) { setMode('manual'); setF(EMPTY); setError(null); setResult(null); }
  }, [visible]);

  const submitManual = async () => {
    if (savingRef.current) return;
    if (!f.po_number.trim()) { setError('PO number is required'); return; }
    savingRef.current = true;
    setSaving(true); setError(null);
    try {
      await addPo({ ...f, po_amount: Number(f.po_amount) || 0 }, orgId);
      toast.success('PO added', f.po_number.trim());
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add PO');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const importCsv = async () => {
    if (savingRef.current) return;
    let file = null;
    try {
      file = await pickDocument({ extensions: ['csv'] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the file');
      return;
    }
    if (!file) return;
    savingRef.current = true;
    setSaving(true); setError(null); setResult(null);
    try {
      let text = '';
      try {
        text = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 });
      } catch {
        try {
          text = await new File(file.uri).text();
        } catch {
          throw new Error('Could not read the file');
        }
      }
      const rows = parseCsv(text).filter((r) => r && Object.keys(r).length);
      if (!rows.length) throw new Error('No rows found in file');
      const d = await importPos(rows, orgId);
      setResult(`Imported ${d.imported} PO(s).`);
      setTimeout(onDone, 900);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const errorText = error ? <Text style={{ color: toneText('#EF4444', t.isDark), fontSize: 13, marginTop: 4 }}>{error}</Text> : null;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Add / Import PO"
      footer={mode === 'manual' ? (
        <>
          <Btn label="Cancel" outline color={t.subtext} onPress={onClose} style={{ flex: 1 }} />
          <Btn label="Add PO" color={t.primaryFill} onPress={submitManual} loading={saving} style={{ flex: 2 }} />
        </>
      ) : null}
    >
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        {(['manual', 'import'] as const).map((m) => (
          <Chip key={m} label={m === 'manual' ? 'Add one' : 'Import CSV'} active={mode === m} color={t.primaryFill} onPress={() => { setMode(m); setError(null); }} />
        ))}
      </View>

      {mode === 'manual' ? (
        <View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Field label="PO number *" value={f.po_number} onChangeText={(v) => set('po_number', v)} placeholder="PO-25/26-1234" autoCapitalize="characters" style={{ flex: 1 }} />
            <Field label="PO amount (₹)" value={f.po_amount} onChangeText={(v) => set('po_amount', v)} keyboardType="decimal-pad" style={{ flex: 1 }} />
          </View>
          <Field label="Vendor" value={f.vendor_name} onChangeText={(v) => set('vendor_name', v)} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <ChoiceField
              label="Department"
              value={f.department}
              options={[{ value: '', label: '—' }, { value: 'Capex', label: 'Capex' }, { value: 'Opex', label: 'Opex' }]}
              onChange={(v) => set('department', v)}
              style={{ flex: 1 }}
            />
            <Field label="Category" value={f.category} onChangeText={(v) => set('category', v)} style={{ flex: 1 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Field label="Site / Project" value={f.project_name} onChangeText={(v) => set('project_name', v)} style={{ flex: 1 }} />
            <OptionalDateField label="PO date" value={f.po_date} onChange={(v) => set('po_date', v)} style={{ flex: 1 }} />
          </View>
          {errorText}
        </View>
      ) : (
        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.input, marginBottom: 12 }}>
            <Text style={{ color: t.subtext, fontSize: 12, flex: 1 }}>Download the CSV template with all columns accepted by the PO importer.</Text>
            <Btn
              label="Template"
              outline
              icon="download-outline"
              color={t.primary}
              onPress={() => shareCsv(TEMPLATE, 'po_import_template.csv').catch((e) => toast.fromError(e, 'Could not create the template.'))}
              style={{ paddingVertical: 8, paddingHorizontal: 12 }}
            />
          </View>
          <Text style={{ color: t.subtext, fontSize: 13, marginBottom: 12 }}>
            Upload a CSV. Recognised columns: <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>Purchase Order# / PO No, Vendor Name, Amount / PO Value, Status, Department, Project Name / Site, Category</Text>. Re-imports update by PO number.
          </Text>
          <TouchableOpacity
            onPress={importCsv}
            disabled={saving}
            accessibilityRole="button"
            style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'row', paddingVertical: 32, borderWidth: 1, borderStyle: 'dashed', borderColor: t.border, borderRadius: 12 }}
          >
            {saving ? <ActivityIndicator size="small" color={t.subtext} /> : <Ionicons name="cloud-upload-outline" size={20} color={t.subtext} />}
            <Text style={{ color: t.subtext, fontSize: 14, marginLeft: 8 }}>{saving ? 'Importing…' : 'Choose CSV file'}</Text>
          </TouchableOpacity>
          {result ? <Text style={{ color: toneText(EMERALD, t.isDark), fontSize: 13, marginTop: 10 }}>{result}</Text> : null}
          {errorText}
        </View>
      )}
    </Sheet>
  );
}
