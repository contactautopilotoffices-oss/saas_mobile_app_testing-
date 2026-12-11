// @ts-nocheck
/**
 * Standard Items Template import — port of web CatalogTemplateUploadModal:
 * download (blank / current items) -> pick .xlsx -> preview (nothing saved) -> decide
 * Keep / Legacy / Retire for items the file leaves out -> apply -> optional exact undo.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { Sheet, Chip, Btn, Banner, usePalette, ui, ACCENT, DANGER, WARN, SUCCESS, toneText } from './CatalogUi';
import {
  downloadCatalogTemplate,
  previewCatalogImport,
  commitCatalogImport,
  rollbackCatalogImport,
} from '@/services/procurementCatalogService';

const ACTION_STYLES = {
  create: { label: 'New', color: SUCCESS, icon: 'add' },
  update: { label: 'Update', color: WARN, icon: 'refresh' },
  unchanged: { label: 'No change', color: '#94A3B8', icon: 'remove' },
  error: { label: 'Error', color: DANGER, icon: 'warning' },
};

const DECISIONS = [
  { value: 'keep', label: 'Keep', color: '#334155' },
  { value: 'legacy', label: 'Legacy', color: WARN },
  { value: 'retire', label: 'Retire', color: DANGER },
];

/** Mirrors the template headers, so the diff names columns as the sheet does (web FIELD_LABELS). */
const FIELD_LABELS = {
  sort_order: 'Sr. No.',
  name: 'Item Description',
  category: 'Category',
  unit: 'Unit',
  brand: 'brands',
  unit_price: 'final rate',
  photo_url: 'IMAGE',
  description: 'Description',
  color_size_details: 'Specification',
  is_active: 'Status',
  lifecycle: 'Lifecycle',
};

export default function CatalogTemplateImportSheet({ visible, onClose, organizationId, onCommitted }: any) {
  const p = usePalette();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [rollback, setRollback] = useState<any>(null);
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [onlyChanges, setOnlyChanges] = useState(true);

  const reset = () => {
    setPreview(null);
    setResult(null);
    setRollback(null);
    setError('');
    setDecisions({});
    setOnlyChanges(true);
  };

  useEffect(() => {
    if (visible) reset();
  }, [visible]);

  const download = async (mode: 'blank' | 'current') => {
    setDownloading(mode);
    setError('');
    const res = await downloadCatalogTemplate(organizationId, mode);
    setDownloading(null);
    if (res.error) setError(res.error);
  };

  const pickAndPreview = async () => {
    setError('');
    let file;
    try {
      file = await pickDocument({ extensions: ['xlsx'], maxBytes: 50 * 1024 * 1024 });
    } catch (e: any) {
      setError(e?.message || 'Could not open that file');
      return;
    }
    if (!file) return;
    setUploading(true);
    setPreview(null);
    const res = await previewCatalogImport(organizationId, file);
    setUploading(false);
    if (res.error || !res.data) {
      setError(res.error || 'Could not read this file');
      return;
    }
    // Everything absent from the template defaults to "keep".
    setDecisions({});
    setPreview(res.data);
  };

  const setDecision = (id: string, d: string) =>
    setDecisions((prev) => {
      const next = { ...prev };
      if (d === 'keep') delete next[id];
      else next[id] = d;
      return next;
    });

  const setAll = (d: string) => {
    if (!preview) return;
    if (d === 'keep') return setDecisions({});
    const next = {};
    for (const it of preview.absent_items) next[it.id] = d;
    setDecisions(next);
  };

  const decisionCounts = useMemo(() => {
    const v = Object.values(decisions);
    return { legacy: v.filter((x) => x === 'legacy').length, retire: v.filter((x) => x === 'retire').length };
  }, [decisions]);

  const applicable = preview
    ? preview.counts.created_count + preview.counts.updated_count + decisionCounts.legacy + decisionCounts.retire
    : 0;

  const visibleRows = useMemo(() => {
    if (!preview) return [];
    return onlyChanges ? preview.rows.filter((r) => r.action !== 'unchanged') : preview.rows;
  }, [preview, onlyChanges]);

  const commit = async () => {
    if (!preview) return;
    setCommitting(true);
    setError('');
    const res = await commitCatalogImport({
      batch_id: preview.batch_id,
      organizationId,
      legacy_ids: Object.keys(decisions).filter((id) => decisions[id] === 'legacy'),
      retire_ids: Object.keys(decisions).filter((id) => decisions[id] === 'retire'),
    });
    setCommitting(false);
    if (res.error || !res.data) {
      setError(res.error || 'Could not apply this import');
      return;
    }
    setResult(res.data);
    onCommitted?.();
  };

  const undo = async () => {
    if (!result) return;
    setRollingBack(true);
    setError('');
    const res = await rollbackCatalogImport(result.batch_id, organizationId);
    setRollingBack(false);
    if (res.error || !res.data) {
      setError(res.error || 'Could not undo this import');
      return;
    }
    setRollback(res.data);
    onCommitted?.();
  };

  const Stat = ({ label, value, color }) => (
    <View style={{ width: '31%', marginRight: '2%', marginBottom: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: p.border, backgroundColor: p.card }}>
      <Text style={{ color, fontFamily: 'Poppins-SemiBold', fontSize: 20 }}>{value}</Text>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' }}>{label}</Text>
    </View>
  );

  const subtitle = rollback ? 'Import undone' : result ? 'Import applied' : preview ? `Review · ${preview.file_name}` : 'Download · Fill · Upload';

  let footer = null;
  if (result) {
    footer = (
      <>
        <Btn label="Upload another file" outline color={ACCENT} onPress={reset} style={{ flex: 1 }} />
        <Btn label="Done" onPress={onClose} style={{ flex: 1 }} />
      </>
    );
  } else if (preview) {
    footer = (
      <>
        <Btn label="Start over" outline color={p.subtext} onPress={reset} style={{ flex: 1 }} />
        <Btn
          label={applicable > 0 ? `Apply ${applicable} change${applicable === 1 ? '' : 's'}` : 'Nothing to apply'}
          disabled={applicable === 0}
          loading={committing}
          onPress={commit}
          style={{ flex: 1 }}
        />
      </>
    );
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Standard Items Template" subtitle={subtitle} footer={footer}>
      {error ? <Banner text={error} onClose={() => setError('')} /> : null}

      {result ? (
        <View>
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border, alignItems: 'center' }]}>
            <Ionicons
              name={rollback ? 'arrow-undo' : result.success ? 'checkmark-circle' : 'warning'}
              size={34}
              color={rollback ? ACCENT : result.success ? SUCCESS : WARN}
            />
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 16, marginTop: 6 }}>
              {rollback ? 'Import undone' : result.success ? 'Catalog updated' : 'Applied with problems'}
            </Text>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, textAlign: 'center', marginTop: 4 }}>
              {rollback
                ? `${rollback.reverted_updates} item${rollback.reverted_updates === 1 ? '' : 's'} put back, ${rollback.deactivated_new_items} new item${rollback.deactivated_new_items === 1 ? '' : 's'} deactivated, ${rollback.restored_items} restored.`
                : 'Every property will now see this list on its monthly requisition.'}
            </Text>
          </View>

          {!rollback && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Stat label="Added" value={result.created} color={SUCCESS} />
              <Stat label="Updated" value={result.updated} color={WARN} />
              <Stat label="Legacy" value={result.marked_legacy} color={WARN} />
              <Stat label="Retired" value={result.retired} color={DANGER} />
            </View>
          )}
          {!rollback && result.skipped_errors > 0 && (
            <Banner
              kind="warn"
              text={`${result.skipped_errors} row${result.skipped_errors === 1 ? '' : 's'} had errors and ${result.skipped_errors === 1 ? 'was' : 'were'} skipped.`}
            />
          )}
          {!rollback && result.failures?.length > 0 && (
            <View style={{ marginBottom: 10 }}>
              {result.failures.map((f, i) => (
                <Text key={i} style={{ color: toneText(DANGER, p.isDark), fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
                  {f.row ? `Row ${f.row}: ` : ''}
                  {f.message}
                </Text>
              ))}
            </View>
          )}
          {rollback && rollback.failures?.length > 0 && (
            <View style={{ marginBottom: 10 }}>
              {rollback.failures.map((f, i) => (
                <Text key={i} style={{ color: toneText(DANGER, p.isDark), fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{f}</Text>
              ))}
            </View>
          )}
          {!rollback && (
            <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
              <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginBottom: 4 }}>Not what you expected?</Text>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>
                This import can be undone exactly — updated fields go back to their previous values, newly added items are
                deactivated, and items marked Legacy or Retired are restored.
              </Text>
              <Btn label={rollingBack ? 'Undoing…' : 'Undo this import'} icon="arrow-undo" outline color={DANGER} loading={rollingBack} onPress={undo} />
            </View>
          )}
        </View>
      ) : preview ? (
        <View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            <Stat label="New items" value={preview.counts.created_count} color={SUCCESS} />
            <Stat label="Updates" value={preview.counts.updated_count} color={WARN} />
            <Stat label="No change" value={preview.counts.unchanged_count} color={p.subtext} />
            <Stat label="Errors" value={preview.counts.error_count} color={DANGER} />
            <Stat label="Photos" value={preview.counts.photo_count} color={p.text} />
          </View>
          <Banner
            kind="warn"
            text={`Nothing has been saved yet. Review the changes below, then apply.${preview.truncated ? ' Only the first 5,000 rows of this file were read.' : ''}${
              preview.unmatched_headers?.length ? ` Ignored column${preview.unmatched_headers.length === 1 ? '' : 's'}: ${preview.unmatched_headers.join(', ')}.` : ''
            }`}
          />
          {preview.counts.created_count > 0 && preview.absent_items.length > 0 && (
            <Banner
              kind="warn"
              text={`This file adds ${preview.counts.created_count} item${preview.counts.created_count === 1 ? '' : 's'} and leaves out ${preview.absent_items.length}. Items are matched on their description, so a renamed item looks like a new one — check both lists for the same product under two names, and mark the old entry Legacy if so.`}
            />
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Text style={[ui.sectionTitle, { color: p.subtext, flex: 1 }]}>
              Rows{preview.rows_returned < preview.counts.row_count ? ` (first ${preview.rows_returned} of ${preview.counts.row_count})` : ''}
            </Text>
            <TouchableOpacity onPress={() => setOnlyChanges((v) => !v)}>
              <Text style={{ color: toneText(ACCENT, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{onlyChanges ? 'Show all rows' : 'Show only changes'}</Text>
            </TouchableOpacity>
          </View>
          {visibleRows.length === 0 && (
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 12 }}>Nothing to change — this file matches the catalog exactly.</Text>
          )}
          {visibleRows.map((row) => {
            const st = ACTION_STYLES[row.action] || ACTION_STYLES.unchanged;
            return (
              <View key={row.rowNumber} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: p.border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: st.color + '22', marginRight: 8 }}>
                    <Ionicons name={st.icon} size={10} color={toneText(st.color, p.isDark)} />
                    <Text style={{ color: toneText(st.color, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 10, marginLeft: 3 }}>{st.label}</Text>
                  </View>
                  <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 10, marginRight: 6 }}>#{row.rowNumber}</Text>
                  <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, flex: 1 }} numberOfLines={2}>{row.name || '(no name)'}</Text>
                  {row.photo_url ? <Ionicons name="image-outline" size={14} color={p.subtext} /> : null}
                </View>
                {row.item_code ? <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 2 }}>{row.item_code}</Text> : null}
                {row.errors?.length > 0 && <Text style={{ color: toneText(DANGER, p.isDark), fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 3 }}>{row.errors.join(' · ')}</Text>}
                {Object.keys(row.changes || {}).length > 0 && (
                  <View style={{ marginTop: 3 }}>
                    {Object.entries(row.changes).map(([field, ch]: any) => (
                      <Text key={field} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                        {FIELD_LABELS[field] || field}: {String(ch.from ?? '—').slice(0, 28) || '—'} → {String(ch.to ?? '—').slice(0, 28)}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
            );
          })}

          {preview.absent_items.length > 0 && (
            <View style={{ marginTop: 18 }}>
              <Text style={[ui.sectionTitle, { color: p.subtext, marginBottom: 4 }]}>Not in this file ({preview.absent_items.length})</Text>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 8 }}>
                Keep: nothing changes. Legacy: stays in Manage Items but is no longer offered on new requisitions. Retire: deactivated, never
                deleted.
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
                <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginRight: 8, alignSelf: 'center' }}>Set all:</Text>
                {DECISIONS.map((d) => (
                  <Chip key={d.value} small label={d.label} color={d.color} onPress={() => setAll(d.value)} />
                ))}
              </View>
              {preview.absent_items.map((it) => {
                const current = decisions[it.id] || 'keep';
                return (
                  <View key={it.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: p.border }}>
                    <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{it.name}</Text>
                    <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 6 }}>
                      {[it.item_code, it.category, it.lifecycle === 'legacy' ? 'Legacy' : null].filter(Boolean).join(' · ')}
                      {it.stock_property_count > 0
                        ? ` · Held at ${it.stock_property_count} site${it.stock_property_count === 1 ? '' : 's'} (${it.stock_total_qty} in stock)`
                        : ' · Not in stock anywhere'}
                    </Text>
                    <View style={{ flexDirection: 'row' }}>
                      {DECISIONS.map((d) => (
                        <Chip key={d.value} small label={d.label} color={d.color} active={current === d.value} onPress={() => setDecision(it.id, d.value)} />
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      ) : (
        <View>
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginBottom: 4 }}>1. Download the template</Text>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>
              Start blank, or with the current item list so you can edit and re-upload it.
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn label="Blank" icon="download-outline" outline loading={downloading === 'blank'} onPress={() => download('blank')} style={{ flex: 1 }} />
              <Btn
                label="Current items"
                icon="download-outline"
                outline
                loading={downloading === 'current'}
                onPress={() => download('current')}
                style={{ flex: 1 }}
              />
            </View>
          </View>
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginBottom: 4 }}>2. Upload the filled file</Text>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>
              The upload is previewed first — nothing is saved until you apply it. Re-uploading the same file changes nothing.
            </Text>
            <Btn label={uploading ? 'Reading file…' : 'Choose .xlsx file'} icon="cloud-upload-outline" loading={uploading} onPress={pickAndPreview} />
          </View>
        </View>
      )}
    </Sheet>
  );
}
