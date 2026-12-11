// Port of web InviteLinkGenerator (saas_one/frontend/components/dashboard/InviteLinkGenerator.tsx):
// master admins generate a property signup link (role, expiry days, max uses), see the last 10 links,
// and share the link or its QR code. The QR uses the local encoder from the checklist module.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Share,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import IconButton from '@/components/ui/IconButton';
import DropdownPicker from '@/components/ui/DropdownPicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import Svg, { Path, Rect } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { X, Link as LinkIcon, Share2, QrCode } from 'lucide-react-native';
import { encodeQR } from '@/components/checklist/qrEncoder';
import {
  INVITE_LINK_ROLE_OPTIONS,
  fetchOrganizationProperties,
  formatRoleLabel,
  generateInviteLink,
  isInviteLinkActive,
  listInviteLinks,
  type InviteLink,
  type OrgProperty,
} from '@/services/userService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
interface Props {
  visible: boolean;
  onClose: () => void;
  organizationId: string;
  /** Pre-selected property (the one the Users screen is open on). */
  defaultPropertyId?: string;
}

const QUIET = 4;

// Web InviteLinkGenerator labels "tenant" as "Client".
const roleLabel = (r: string) => (r === 'tenant' ? 'Client' : formatRoleLabel(r));

function QRImage({ value, svgRef }: { value: string; svgRef: React.MutableRefObject<any> }) {
  const styles = useStyles();
  const { path, dim } = useMemo(() => {
    try {
      const matrix = encodeQR(value);
      let d = '';
      matrix.forEach((row, y) =>
        row.forEach((dark, x) => {
          if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
        }),
      );
      return { path: d, dim: matrix.length + QUIET * 2 };
    } catch {
      return { path: '', dim: 0 };
    }
  }, [value]);

  if (!dim) return <Text style={styles.muted}>Link is too long for a QR code. Share the link instead.</Text>;
  return (
    <Svg ref={svgRef} width={200} height={200} viewBox={`0 0 ${dim} ${dim}`}>
      <Rect x={0} y={0} width={dim} height={dim} fill="#FFFFFF" />
      <Path d={path} fill="#000000" />
    </Svg>
  );
}

export default function InviteLinkGeneratorModal({ visible, onClose, organizationId, defaultPropertyId }: Props) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const [properties, setProperties] = useState<OrgProperty[]>([]);
  const [propertyId, setPropertyId] = useState(defaultPropertyId || '');
  const [role, setRole] = useState('tenant');
  const [expiryDays, setExpiryDays] = useState('7');
  const [maxUses, setMaxUses] = useState('1');
  const [generating, setGenerating] = useState(false);
  const insets = useSafeAreaInsets();
  const [generated, setGenerated] = useState<InviteLink | null>(null);
  const [recent, setRecent] = useState<InviteLink[]>([]);
  const [sharingQr, setSharingQr] = useState(false);
  const svgRef = useRef<any>(null);

  useEffect(() => {
    if (!visible || !organizationId) return;
    fetchOrganizationProperties(organizationId).then((props) => {
      setProperties(props);
      setPropertyId((prev) => prev || defaultPropertyId || props[0]?.id || '');
    });
    listInviteLinks({ organizationId }).then((links) => setRecent(links.slice(0, 10)));
  }, [visible, organizationId, defaultPropertyId]);

  async function handleGenerate() {
    if (!organizationId || !propertyId || generating) return;
    const days = Math.min(Math.max(parseInt(expiryDays, 10) || 1, 1), 365);
    const uses = Math.min(Math.max(parseInt(maxUses, 10) || 1, 1), 1000);
    setGenerating(true);
    const res = await generateInviteLink({ organizationId, propertyId, role, expiryDays: days, maxUses: uses });
    setGenerating(false);
    if (!res.success || !res.link) {
      toast.error(friendlyError(res.error, "Couldn't generate the link."));
      return;
    }
    setGenerated(res.link);
    toast.success('Invite link generated');
    listInviteLinks({ organizationId }).then((links) => setRecent(links.slice(0, 10)));
  }

  async function shareLink(link: InviteLink) {
    try {
      await Share.share({ message: link.invite_url, url: link.invite_url });
    } catch (err: any) {
      toast.fromError(err, "Couldn't share the link.");
    }
  }

  // Same PNG export as ChecklistQRModal: render the SVG to a cache file, then share it.
  function writePng(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!svgRef.current?.toDataURL) {
        reject(new Error('QR image is not ready'));
        return;
      }
      svgRef.current.toDataURL(
        (base64: string) => {
          try {
            const file = new File(Paths.cache, `Invite_QR_${Date.now()}.png`);
            file.create();
            file.write(base64, { encoding: 'base64' });
            resolve(file.uri);
          } catch (err) {
            reject(err);
          }
        },
        { width: 1024, height: 1024 },
      );
    });
  }

  async function shareQr() {
    setSharingQr(true);
    try {
      const uri = await writePng();
      if (!(await Sharing.isAvailableAsync())) {
        toast.warning('Sharing unavailable', 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Invite QR', UTI: 'public.png' });
    } catch (err: any) {
      toast.fromError(err, "Couldn't share the QR code.");
    } finally {
      setSharingQr(false);
    }
  }

  function handleClose() {
    setGenerated(null);
    onClose();
  }

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={handleClose}>
      {/* Edge-to-edge: the expiry / max-uses inputs need keyboard avoidance on iOS; Android adjustResize handles it natively. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <LinkIcon size={18} color="#708F96" />
              <Text style={styles.title}>Generate Invite Link</Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={handleClose} size={20} color={tp.accent('#94A3B8')} />
          </View>

          <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} showsVerticalScrollIndicator={false}>
            <DropdownPicker
              label="Property"
              value={propertyId}
              options={properties.map((p) => ({ id: p.id, name: p.name, icon: 'business-outline' as const }))}
              onSelect={setPropertyId}
              placeholder="Select Target Property..."
              modalTitle="Select Target Property"
              accentColor="#708F96"
              containerStyle={{ marginBottom: 12 }}
            />

            <Text style={styles.label}>Role</Text>
            <View style={styles.chips}>
              {INVITE_LINK_ROLE_OPTIONS.map((r) => {
                const on = role === r;
                return (
                  <TouchableOpacity key={r} style={[styles.option, on && styles.optionOn]} onPress={() => setRole(r)}>
                    <Text style={[styles.optionText, on && styles.optionTextOn]}>{roleLabel(r)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Expires In (Days)</Text>
                <TextInput style={styles.input} value={expiryDays} onChangeText={setExpiryDays} keyboardType="number-pad" maxLength={3} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Max Uses</Text>
                <TextInput style={styles.input} value={maxUses} onChangeText={setMaxUses} keyboardType="number-pad" maxLength={4} />
              </View>
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, (!propertyId || generating) && { opacity: 0.5 }]}
              onPress={handleGenerate}
              disabled={!propertyId || generating}
              activeOpacity={0.8}
            >
              {generating ? <ActivityIndicator size="small" color={tp.text} /> : <Text style={styles.primaryText}>Generate Link</Text>}
            </TouchableOpacity>

            {generated && (
              <View style={styles.result}>
                <Text style={styles.resultTitle}>Link generated</Text>
                <Text style={styles.url} selectable>{generated.invite_url}</Text>
                <View style={styles.qrWrap}>
                  <QRImage value={generated.invite_url} svgRef={svgRef} />
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.meta}>Expires {new Date(generated.expires_at).toLocaleDateString()}</Text>
                  <Text style={styles.meta}>Max uses {generated.max_uses}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <TouchableOpacity style={styles.secondaryBtn} onPress={() => shareLink(generated)} activeOpacity={0.8}>
                    <Share2 size={14} color={tp.text} />
                    <Text style={styles.secondaryText}>Share Link</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.secondaryBtn} onPress={shareQr} disabled={sharingQr} activeOpacity={0.8}>
                    {sharingQr ? <ActivityIndicator size="small" color={tp.text} /> : <QrCode size={14} color={tp.text} />}
                    <Text style={styles.secondaryText}>Share QR</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <Text style={[styles.label, { marginTop: 18 }]}>Recent Links</Text>
            {recent.length === 0 && <Text style={styles.muted}>No invite links yet</Text>}
            {recent.map((link) => {
              const active = isInviteLinkActive(link);
              return (
                <View key={link.id} style={styles.linkRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.linkTitle} numberOfLines={1}>
                      {link.property?.name || 'Property'} · {roleLabel(link.role)}
                    </Text>
                    <Text style={styles.meta}>
                      Expires: {new Date(link.expires_at).toLocaleDateString()} · Uses: {link.current_uses ?? 0}/{link.max_uses}
                    </Text>
                    <Text style={[styles.meta, { fontFamily: 'Urbanist-Bold', color: active ? '#10B981' : '#FB7185' }]}>
                      {active ? 'Active' : 'Expired'}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => shareLink(link)} hitSlop={8} style={styles.iconBtn}>
                    <Share2 size={16} color={tp.accent('#CBD5E1')} />
                  </TouchableOpacity>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  card: {
    maxHeight: '92%',
    backgroundColor: tp.surface('#0B0F1A'),
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  title: { color: tp.text, fontFamily: 'Urbanist-Bold', fontSize: 17 },
  label: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', marginTop: 12, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tp.line(0.12),
    backgroundColor: tp.fill(0.03),
    maxWidth: '100%',
  },
  optionOn: { borderColor: '#708F96', backgroundColor: 'rgba(112,143,150,0.25)' },
  optionText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  optionTextOn: { fontFamily: 'Urbanist-Bold', color: tp.text },
  input: {
    color: tp.text,
    borderWidth: 1,
    borderColor: tp.line(0.12),
    backgroundColor: tp.fill(0.03),
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  primaryBtn: { marginTop: 16, backgroundColor: '#4F6E75', borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  primaryText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  result: {
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.3)',
    backgroundColor: 'rgba(16,185,129,0.06)',
  },
  resultTitle: { color: '#10B981', fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 6 },
  url: { color: tp.accent('#E2E8F0'), fontFamily: 'Urbanist-Regular', fontSize: 12 },
  qrWrap: { alignItems: 'center', marginTop: 12, padding: 8, backgroundColor: '#FFFFFF', borderRadius: 12, alignSelf: 'center' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  meta: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 },
  muted: { color: '#64748B', fontFamily: 'Urbanist-Regular', fontSize: 12 },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(112,143,150,0.35)',
  },
  secondaryText: { color: tp.text, fontFamily: 'Urbanist-Bold', fontSize: 12 },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: tp.line(0.06),
  },
  linkTitle: { color: tp.accent('#E2E8F0'), fontFamily: 'Urbanist-Bold', fontSize: 13 },
  iconBtn: { padding: 8 },
});
const useStyles = createThemedStyles(makeStyles);
