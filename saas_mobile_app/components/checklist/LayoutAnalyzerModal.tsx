import React, { useState } from 'react';
import { Modal, View, Text, TouchableOpacity, ScrollView, Image, ActivityIndicator } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Sparkles, Camera, Image as ImageIcon, MapPin, ChevronRight, CheckSquare, RefreshCw, AlertCircle } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import IconButton from '@/components/ui/IconButton';
import { requestCameraPermissionWithSettings, requestMediaLibraryPermissionWithSettings } from '@/utils/permissions';
import { checklistService, LayoutAreaSuggestion } from '@/services/checklistService';

/**
 * Port of web SOPLayoutAnalyzerModal ("AI Template Generator · From Building Layout").
 * Pick or take a floor plan photo → /api/checklist/analyze-layout → areas with suggested templates →
 * "Use This" hands the template to the caller, which opens the normal template form prefilled
 * (web onSelectTemplate → SOPTemplateFormModal initialData) so the user reviews/edits and saves
 * through the existing template POST. Web also accepts a PDF (renders page 1 with pdfjs);
 * mobile takes images only.
 */

export interface LayoutTemplatePrefill {
  title: string;
  description: string;
  category: string;
  frequency: string;
  items: { title: string; type: string }[];
}

interface Props {
  visible: boolean;
  propertyId: string;
  onClose: () => void;
  onSelectTemplate: (template: LayoutTemplatePrefill) => void;
}

const CATEGORY_COLORS: Record<string, { bg: string; fg: string }> = {
  cleaning: { bg: '#ECFDF5', fg: '#059669' },
  maintenance: { bg: '#EFF6FF', fg: '#2563EB' },
  safety: { bg: '#FFF1F2', fg: '#E11D48' },
  security: { bg: '#F5F3FF', fg: '#7C3AED' },
  inspection: { bg: '#FFFBEB', fg: '#D97706' },
};

function frequencyLabel(freq: string): string {
  const m = (freq || '').match(/^every_(\d+)_hours?$/);
  if (m) return parseInt(m[1], 10) === 1 ? 'Every 1 hr' : `Every ${m[1]} hrs`;
  const map: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', on_demand: 'On Demand' };
  return map[freq] ?? freq;
}

type Step = 'upload' | 'loading' | 'results' | 'error';

export default function LayoutAnalyzerModal({ visible, propertyId, onClose, onSelectTemplate }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const [step, setStep] = useState<Step>('upload');
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<LayoutAreaSuggestion[]>([]);
  const [expandedArea, setExpandedArea] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const reset = () => {
    setStep('upload');
    setPreviewUri(null);
    setSuggestions([]);
    setExpandedArea(null);
    setErrorMsg('');
  };

  const close = () => {
    reset();
    onClose();
  };

  const pick = async (source: 'camera' | 'gallery') => {
    const granted = source === 'camera' ? await requestCameraPermissionWithSettings() : await requestMediaLibraryPermissionWithSettings();
    if (!granted) return;
    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, allowsEditing: false });
    if (result.canceled || !result.assets?.[0]) return;
    setPreviewUri(result.assets[0].uri);
    setStep('upload');
  };

  const analyze = async () => {
    if (!previewUri) return;
    setStep('loading');
    try {
      const data = await checklistService.analyzeLayout(propertyId, previewUri);
      if (!data.suggestions || data.suggestions.length === 0) {
        throw new Error('No areas detected. Please upload a clearer floor plan image.');
      }
      setSuggestions(data.suggestions);
      setExpandedArea(0);
      setStep('results');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to analyze layout');
      setStep('error');
    }
  };

  const applyTemplate = (area: LayoutAreaSuggestion, template: LayoutAreaSuggestion['templates'][number]) => {
    onSelectTemplate({
      title: template.title,
      description: `${template.description} — ${area.area} (${area.floor})`,
      category: area.category,
      frequency: template.frequency,
      items: template.items || [],
    });
    reset();
  };

  const btn = (bg: string, border?: string) => ({
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: bg,
    borderWidth: border ? 1 : 0,
    borderColor: border,
  });

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}>
        <View style={{ maxHeight: '92%', backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 24 }}>
          {/* Header */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: colors.primary + '20', justifyContent: 'center', alignItems: 'center' }}>
              <Sparkles size={16} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontFamily: 'Urbanist-Bold', color: colors.text }}>AI Template Generator</Text>
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 1 }}>From Building Layout</Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={close} size={18} color={colors.textSecondary} style={{ marginRight: -10 }} />
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
            {step === 'upload' && (
              <>
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary }}>
                  Take or choose a photo of a floor plan or building layout. AI will identify areas and suggest checklist templates for each.
                </Text>
                {previewUri ? (
                  <View style={{ borderRadius: 14, borderWidth: 1, borderColor: colors.primary + '60', overflow: 'hidden', backgroundColor: colors.surface }}>
                    <Image resizeMethod="resize" source={{ uri: previewUri }} style={{ width: '100%', height: 240 }} resizeMode="contain" />
                  </View>
                ) : (
                  <View style={{ alignItems: 'center', paddingVertical: 32, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.border }}>
                    <ImageIcon size={26} color={colors.textTertiary} />
                    <Text style={{ fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text, marginTop: 8 }}>No floor plan selected</Text>
                    <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textTertiary, marginTop: 2 }}>JPEG · PNG · WebP</Text>
                  </View>
                )}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity onPress={() => pick('camera')} style={btn(colors.surface, colors.border)}>
                    <Camera size={14} color={colors.text} />
                    <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: 'uppercase' }}>Take Photo</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => pick('gallery')} style={btn(colors.surface, colors.border)}>
                    <ImageIcon size={14} color={colors.text} />
                    <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: 'uppercase' }}>{previewUri ? 'Change' : 'Gallery'}</Text>
                  </TouchableOpacity>
                </View>
                {previewUri && (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity onPress={reset} style={btn('transparent', colors.border)}>
                      <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase' }}>Clear</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={analyze} style={btn(colors.primaryFill)}>
                      <Sparkles size={13} color="#FFF" />
                      <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFF', textTransform: 'uppercase' }}>Analyze Layout</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}

            {step === 'loading' && (
              <View style={{ alignItems: 'center', paddingVertical: 48, gap: 10 }}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>Analyzing Floor Plan</Text>
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, textAlign: 'center' }}>
                  AI is identifying areas and generating tailored checklist templates…
                </Text>
              </View>
            )}

            {step === 'error' && (
              <View style={{ alignItems: 'center', paddingVertical: 36, gap: 10 }}>
                <AlertCircle size={26} color="#F43F5E" />
                <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>Failed</Text>
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, textAlign: 'center' }}>{errorMsg}</Text>
                <TouchableOpacity onPress={reset} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.text }}>
                  <RefreshCw size={12} color={colors.background} />
                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.background, textTransform: 'uppercase' }}>Try Again</Text>
                </TouchableOpacity>
              </View>
            )}

            {step === 'results' && (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, flex: 1 }}>
                    Found <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.text }}>{suggestions.length} areas</Text> — pick a template to review and save it
                  </Text>
                  <TouchableOpacity onPress={reset} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} hitSlop={8}>
                    <RefreshCw size={11} color={colors.textTertiary} />
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' }}>Re-analyze</Text>
                  </TouchableOpacity>
                </View>
                {suggestions.map((area, areaIdx) => {
                  const cat = CATEGORY_COLORS[area.category] || { bg: colors.surface, fg: colors.textSecondary };
                  const open = expandedArea === areaIdx;
                  const templates = Array.isArray(area.templates) ? area.templates : [];
                  return (
                    <View key={areaIdx} style={{ borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' }}>
                      <TouchableOpacity
                        onPress={() => setExpandedArea(open ? null : areaIdx)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, backgroundColor: colors.surface }}
                      >
                        <MapPin size={14} color={colors.primary} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text }} numberOfLines={1}>{area.area}</Text>
                          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' }}>{area.floor}</Text>
                        </View>
                        <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: cat.bg }}>
                          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: cat.fg, textTransform: 'uppercase' }}>{area.category}</Text>
                        </View>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary }}>{templates.length}</Text>
                        <ChevronRight size={14} color={colors.textTertiary} style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }} />
                      </TouchableOpacity>
                      {open &&
                        templates.map((template, tIdx) => (
                          <View key={tIdx} style={{ padding: 12, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                              <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text }}>{template.title}</Text>
                                {!!template.description && (
                                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 }}>{template.description}</Text>
                                )}
                              </View>
                              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' }}>
                                  {frequencyLabel(template.frequency)}
                                </Text>
                                <TouchableOpacity
                                  onPress={() => applyTemplate(area, template)}
                                  style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primaryFill }}
                                >
                                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFF', textTransform: 'uppercase' }}>Use This</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                            {(template.items || []).slice(0, 4).map((it, iIdx) => (
                              <View key={iIdx} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <CheckSquare size={11} color={colors.textTertiary} />
                                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, flex: 1 }}>{it.title}</Text>
                              </View>
                            ))}
                            {(template.items || []).length > 4 && (
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, paddingLeft: 17 }}>
                                +{template.items.length - 4} more items
                              </Text>
                            )}
                          </View>
                        ))}
                    </View>
                  );
                })}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
