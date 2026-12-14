// @ts-nocheck
/**
 * Sign in / create account (audit + redesign 2026-11-23).
 * Flow follows web app/(auth)/login: email + password, Google, Zoho, forgot password, sign-up with
 * approval. Look: the app's teal (web tokens) with the black three-triangle mark from the splash.
 */
import React, { useState, useRef, useEffect, forwardRef } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  ActivityIndicator,
  Pressable,
  useWindowDimensions,
  BackHandler,
  Keyboard,
  AccessibilityInfo,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Constants from 'expo-constants';
import Svg, { Path, Rect } from 'react-native-svg';
import { useTheme } from '@/context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch } from '@/utils/api/mobileApi';
import { authService } from '@/services/authService';
import { fetchApprovalStatus } from '@/services/userService';
import { isAwaitingApproval } from '@/types/membership';
import { Colors } from '@/constants/Colors';
import { AutopilotLogo } from '@/components/ui/AutopilotLogo';
import { AutopilotMark } from '@/components/brand/AutopilotMark';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptics } from '@/lib/haptics';
import { friendlyError } from '@/lib/errors';
import { isHrNavRole } from '@/utils/roleNavFilter';
import { mmkvAsyncStorage } from '@/utils/storage';
import { requestSignInLoader, cancelSignInLoader } from '@/lib/startup';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing, interpolateColor, interpolate, Extrapolation } from 'react-native-reanimated';
import { setLoginScreenVisible } from '@/lib/goToLogin';

// ─── Zod schema ───────────────────────────────────────────────────────────────
const signInSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const signUpSchema = z.object({
  fullName: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  confirmPassword: z.string(),
}).refine((data) => data.password === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

type SignInForm = z.infer<typeof signInSchema>;
type SignUpForm = z.infer<typeof signUpSchema>;
type AuthMode = 'signin' | 'signup';

/** The last email that signed in on this phone, offered again next time (never the password). */
const LAST_EMAIL_KEY = 'login:lastEmail';

WebBrowser.maybeCompleteAuthSession();

// ─── Our buildings at night (owner 2026-11-23: "Teal night" direction). Graded JPEGs ≤1080×1920 made
// from the SS Plaza / ETPL / Rabale photos: assets/images/login_night_{tower,glass,block}.jpg.
const NIGHT = '#0B2A30';
const MINT = '#5EEAD4';
// Audit 2026-12-09: readable inks on the white sheet (WCAG AA ≥ 4.5:1). Slate #708F96 was 3.5:1, red #FF3B30 3.6:1.
const TEAL_INK = '#0F766E'; // links, focus, selected tab — 5.5:1 on white
const ERR_INK = '#B42318'; // field and form errors — 6:1
const MUTED_INK = '#5B6470'; // unselected tab, hints — 5.4:1 on #F1F3F5
const SLIDE_INTERVAL = 6000;
const SLIDES = [
  require('../../assets/images/login_night_tower.jpg'),
  require('../../assets/images/login_night_glass.jpg'),
  require('../../assets/images/login_night_block.jpg'),
];

function Slide({ src, active, still }: { src: any; active: boolean; still?: boolean }) {
  const o = useSharedValue(active ? 1 : 0);
  const z = useSharedValue(1);
  useEffect(() => {
    o.value = withTiming(active ? 1 : 0, { duration: still ? 0 : 1200 });
    if (active && !still) {
      z.value = 1;
      z.value = withTiming(1.08, { duration: SLIDE_INTERVAL + 1200, easing: Easing.linear });
    }
  }, [active, still]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: z.value }] }));
  return <Animated.Image source={src} fadeDuration={0} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', resizeMode: 'cover' }, st]} />;
}

/** Full-screen cross-fading photos with a slow zoom (the index is kept by the screen for the dots). */
function NightPhotos({ index, still }: { index: number; still?: boolean }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {SLIDES.map((src, i) => (
        <Slide key={i} src={src} active={i === index} still={still} />
      ))}
    </View>
  );
}

// ─── Field with a label above it ───────────────────────────────────────────────
const Field = forwardRef<TextInput, any>(function Field(
  { label, right, hint, iconName, hasError, error, theme, isDark, secure, onToggleSecure, onFocusChange, ...input },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const errInk = isDark ? theme.error : ERR_INK;
  const focusInk = isDark ? MINT : TEAL_INK;
  const borderColor = hasError ? errInk : focused ? focusInk : isDark ? 'rgba(255,255,255,0.10)' : '#E5E7EB';
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: theme.textSecondary }]}>{label}</Text>
        {right}
      </View>
      <View style={[styles.inputBox, { borderColor, backgroundColor: isDark ? '#22262B' : '#F7F8FA' }]}>
        <Ionicons name={iconName} size={19} color={focused ? focusInk : '#8A94A3'} style={{ marginRight: 10 }} />
        <TextInput
          ref={ref}
          style={[styles.input, { color: isDark ? '#FFFFFF' : '#111827' }]}
          placeholderTextColor={isDark ? 'rgba(255,255,255,0.5)' : '#6B7280'}
          secureTextEntry={secure}
          onFocus={(e) => { setFocused(true); onFocusChange?.(true); input.onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onFocusChange?.(false); input.onBlur?.(e); }}
          {...input}
        />
        {onToggleSecure ? (
          <Pressable
            onPress={onToggleSecure}
            hitSlop={10}
            style={styles.eye}
            accessibilityRole="button"
            accessibilityLabel={secure ? 'Show password' : 'Hide password'}
          >
            <Ionicons name={secure ? 'eye-outline' : 'eye-off-outline'} size={20} color={isDark ? 'rgba(255,255,255,0.6)' : '#6B7280'} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.fieldError}>
          <Ionicons name="alert-circle" size={13} color={errInk} />
          <Text style={[styles.fieldErrorText, { color: errInk }]}>{error}</Text>
        </View>
      ) : hint ? (
        <Text style={[styles.fieldHint, { color: isDark ? theme.textSecondary : MUTED_INK }]}>{hint}</Text>
      ) : null}
    </View>
  );
});

// ─── Sign in / Create account switch (sliding pill on the UI thread) ──────────
function ModeSwitch({ authMode, onSelect, isDark, theme, disabled }: any) {
  const [w, setW] = useState(0);
  const pos = useSharedValue(authMode === 'signin' ? 0 : 1);
  useEffect(() => {
    pos.value = withTiming(authMode === 'signin' ? 0 : 1, { duration: 240, easing: Easing.inOut(Easing.ease) });
  }, [authMode]);
  const pill = useAnimatedStyle(() => ({ width: (w - 8) / 2, transform: [{ translateX: pos.value * ((w - 8) / 2) }] }));
  const on = isDark ? MINT : NIGHT;
  const off = isDark ? 'rgba(230,235,238,0.6)' : MUTED_INK;
  const a = useAnimatedStyle(() => ({ color: interpolateColor(pos.value, [0, 1], [on, off]) }));
  const b = useAnimatedStyle(() => ({ color: interpolateColor(pos.value, [0, 1], [off, on]) }));
  const pick = (m: AuthMode) => {
    if (disabled || m === authMode) return;
    haptics.select();
    onSelect(m);
  };
  return (
    <View
      style={[styles.switch, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F3F5' }]}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      accessibilityRole="tablist"
    >
      {w > 0 && <Animated.View style={[styles.switchPill, { backgroundColor: isDark ? 'rgba(255,255,255,0.14)' : '#FFFFFF' }, pill]} />}
      <Pressable style={styles.switchTab} onPress={() => pick('signin')} accessibilityRole="tab" accessibilityState={{ selected: authMode === 'signin' }}>
        <Animated.Text style={[styles.switchText, a]}>Sign in</Animated.Text>
      </Pressable>
      <Pressable style={styles.switchTab} onPress={() => pick('signup')} accessibilityRole="tab" accessibilityState={{ selected: authMode === 'signup' }}>
        <Animated.Text style={[styles.switchText, b]}>Request access</Animated.Text>
      </Pressable>
    </View>
  );
}

// ─── Provider logos (vector, as on web: no download, sharp at any size) ───────
function GoogleLogo({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <Path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <Path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <Path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </Svg>
  );
}

function ZohoLogo({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <Rect x="2" y="2" width="17" height="17" rx="2.5" stroke="#E42527" strokeWidth="2.5" transform="rotate(-10 10.5 10.5)" />
      <Rect x="21" y="2" width="17" height="17" rx="2.5" stroke="#00A651" strokeWidth="2.5" transform="rotate(10 29.5 10.5)" />
      <Rect x="2" y="21" width="17" height="17" rx="2.5" stroke="#0079C1" strokeWidth="2.5" transform="rotate(10 10.5 29.5)" />
      <Rect x="21" y="21" width="17" height="17" rx="2.5" stroke="#FDB924" strokeWidth="2.5" transform="rotate(-10 29.5 29.5)" />
    </Svg>
  );
}

function ProviderButton({ label, logo, onPress, busy, disabled, theme, isDark }: any) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.provider,
        { borderColor: isDark ? 'rgba(255,255,255,0.14)' : '#E5E7EB', backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#FFFFFF' },
        pressed && { opacity: 0.75 },
        disabled && !busy && { opacity: 0.5 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
    >
      {busy ? <ActivityIndicator size="small" color={theme.primary} /> : logo}
      <Text style={[styles.providerText, { color: theme.textPrimary }]}>{busy ? 'Opening…' : label}</Text>
    </Pressable>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

/** Owner 2026-12-14: no "Select a Property" screen after sign-in. Open the property used last (still held)
 *  or the first one; the header's property switch changes it later. */
function pickStartProperty(ids: string[]): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const saved = require('@/stores/dashboardStore').useDashboardStore.getState().selectedPropertyId as string | null;
  return saved && ids.includes(saved) ? saved : ids[0];
}

export default function LoginScreen() {
  // Follows the in-app theme choice (Settings → Appearance), not the phone setting.
  const { theme: colorScheme } = useTheme();
  const theme = Colors[colorScheme];
  const isDark = colorScheme === 'dark';
  const { height: screenH } = useWindowDimensions();

  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [apiError, setApiError] = useState('');
  const [apiSuccess, setApiSuccess] = useState('');
  const [typing, setTyping] = useState(false);
  // Welcome first; people whose email is remembered open straight on the form (null until known).
  const [stage, setStage] = useState<'welcome' | 'form' | null>(null);
  // The email remembered on this phone ('' when none): titles "Welcome back" and offers "Use another email".
  const [remembered, setRemembered] = useState('');
  // Phone setting "Remove animations": photos stay still (no slow zoom, no auto-advance).
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub?.remove?.();
  }, []);
  // While this screen is up, further "go to login" calls (sign-out paths, guards) are skipped, so the sheet
  // slides up once instead of once per redirect (2026-11-24).
  useEffect(() => {
    setLoginScreenVisible(true);
    return () => setLoginScreenVisible(false);
  }, []);
  const [slide, setSlide] = useState(0);

  const { signIn, signUp } = useAuth();
  const router = useRouter();

  const signInForm = useForm<SignInForm>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
    mode: 'onSubmit',
  });
  const signUpForm = useForm<SignUpForm>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { fullName: '', email: '', password: '', confirmPassword: '' },
    mode: 'onSubmit',
  });

  // Offer the last email used on this phone.
  useEffect(() => {
    mmkvAsyncStorage
      .getItem(LAST_EMAIL_KEY)
      .then((v) => {
        if (v && !signInForm.getValues('email')) signInForm.setValue('email', v);
        setRemembered(v || '');
        setStage(v ? 'form' : 'welcome');
        // Returning user: the email is filled, so go straight to the password (after the sheet slides up).
        if (v) setTimeout(() => focusPassword(), 700);
      })
      .catch(() => setStage('welcome'));
  }, []);

  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  // Android only opens the keyboard for a programmatic focus once the screen has settled; blur first so a field that
  // already has focus still raises it.
  const focusPassword = () => {
    passwordRef.current?.blur();
    requestAnimationFrame(() => passwordRef.current?.focus());
  };
  const suEmailRef = useRef<TextInput>(null);
  const suPasswordRef = useRef<TextInput>(null);
  const suConfirmRef = useRef<TextInput>(null);

  const isSignInLoading = signInForm.formState.isSubmitting;
  const isSignUpLoading = signUpForm.formState.isSubmitting;
  // Google / Zoho: the browser round-trip is in flight (buttons disabled, no double launch).
  const [socialBusy, setSocialBusy] = useState<null | 'google' | 'zoho'>(null);
  const isBusy = isSignInLoading || isSignUpLoading || !!socialBusy;
  const insets = useSafeAreaInsets();

  // ─── Redirect helper ────────────────────────────────────────────────────────
  const resolveAndRedirect = async (authUserId: string) => {
    // Approval gate (web login handler): master admins skip it; any other user who is not
    // approved (is_approved === true || approval_status === 'approved') waits for an admin.
    const approval = await fetchApprovalStatus();
    if (approval?.profile_exists && isAwaitingApproval(approval)) {
      router.replace('/waiting-approval' as any);
      return;
    }

    // Fetch user profile via API - if not found, continue without it (new users)
    let profileRes;
    try {
      profileRes = await apiFetch<{ success: boolean; data: { id: string } | null }>(`/api/users/${authUserId}`);
    } catch {
      // User profile might not exist yet for new users - continue anyway
      profileRes = { success: true, data: null };
    }

    // Fetch organization memberships via API
    const orgMemRes = await apiFetch<{ success: boolean; data: Array<{ organization_id: string; role: string; is_active: boolean | null }> }>('/api/users/me/organization-memberships');
    const orgRows = orgMemRes.success ? orgMemRes.data ?? [] : [];

    // Landing order (same as app/index.tsx and app/callback): org_super_admin first, then HR org roles → /hr.
    // Web login/page.tsx:354 ORG_PRIORITY also ranks org_super_admin above hr_head/hr. HR is read from ORGANIZATION
    // memberships only (web :324,363; the HR server grants HR authority from org roles, not property roles).
    const activeOrgRows = orgRows.filter((m) => m.is_active === true || m.is_active === null);
    // ops_super_admin follows org_super_admin (web ORG_PRIORITY :354) onto the same Ops home.
    if (activeOrgRows.some((m) => m.role === 'org_super_admin' || m.role === 'ops_super_admin')) {
      router.replace('/super-admin' as any);
      return;
    }
    if (activeOrgRows.some((m) => isHrNavRole(m.role))) {
      router.replace('/hr' as any);
      return;
    }

    const ORG_LEVEL_ROLES = ['org_super_admin', 'super_tenant', 'owner', 'admin', 'org_admin', 'maintenance_vendor'];
    const activeOrgMemberships = orgRows.filter(
      (m) => ORG_LEVEL_ROLES.includes(m.role) && (m.is_active === true || m.is_active === null)
    );

    if (activeOrgMemberships.length > 0) {
      const ORG_PRIORITY = ['org_super_admin', 'super_tenant', 'owner', 'admin', 'member'];
      const best = [...activeOrgMemberships].sort((a, b) => {
        const ai = ORG_PRIORITY.indexOf(a.role) === -1 ? 99 : ORG_PRIORITY.indexOf(a.role);
        const bi = ORG_PRIORITY.indexOf(b.role) === -1 ? 99 : ORG_PRIORITY.indexOf(b.role);
        return ai - bi;
      })[0];

      if (best.role === 'org_super_admin') {
        router.replace('/super-admin' as any);
        return;
      }

      // Fetch org properties via API
      const propsRes = await apiFetch<{ success: boolean; data: Array<{ id: string; name: string }> }>(`/api/organizations/${best.organization_id}/properties`);
      const orgProps = propsRes.success ? propsRes.data ?? [] : [];

      if (orgProps && orgProps.length === 1) {
        router.replace(`/property/${orgProps[0].id}` as any);
        return;
      }


      if (orgProps && orgProps.length > 0) {
        router.replace(`/property/${pickStartProperty(orgProps.map((p) => p.id))}` as any);
        return;
      } else {
        router.replace('/property-selection');
        return;
      }
    }

    // Fetch property memberships via API
    const propMemRes = await apiFetch<{ success: boolean; data: Array<{ property_id: string; organization_id: string; role: string; is_active: boolean | null }> }>('/api/users/me/property-memberships');
    const propRows = propMemRes.success ? propMemRes.data ?? [] : [];

    const activePropMemberships = propRows.filter(
      (m) => m.is_active === true || m.is_active === null
    );

    if (activePropMemberships.length === 0) {
      router.replace('/onboarding' as any);
      return;
    }

    // Property admins (one property or several) go straight to the Figma Ops home, like app/index.tsx.
    // Going through /property/<id> first showed a blank screen for ~2 s (access check + redirect).
    const isPropertyAdminOnAny = activePropMemberships.some((p) =>
      ['property_admin', 'admin', 'manager', 'property_manager', 'facility_manager'].includes(p.role?.toLowerCase() || '')
    );
    if (isPropertyAdminOnAny) {
      router.replace('/super-admin' as any);
      return;
    }

    if (activePropMemberships.length === 1) {
      const { property_id: pId } = activePropMemberships[0];
      // Route through /property/[id] which handles role-based dashboard selection
      router.replace(`/property/${pId}`);
      return;
    }


    router.replace(`/property/${pickStartProperty(activePropMemberships.map((m) => m.property_id))}` as any);
  };

  // ─── Handle Zoho Sign In ──────────────────────────────────────────────────
  const handleZohoSignIn = async () => {
    if (isBusy) return;
    setApiError('');
    setSocialBusy('zoho');
    try {
      const apiUrl = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL || 'http://localhost:3000';
      // MUST match the app/callback/index.tsx route so Expo Router catches it globally
      const redirectUrl = Linking.createURL('callback');
      
      const authUrl = `${apiUrl}/api/auth/zoho?redirect_to=${encodeURIComponent(redirectUrl)}`;
      
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUrl, { showInRecents: true });
      
      if (result.type === 'cancel') {
        throw new Error('Authentication was cancelled');
      }
      
      // Success case is handled by app/callback/index.tsx which receives the deep link automatically
    } catch (err: any) {
      setApiError(friendlyError(err, 'Zoho sign-in failed. Please try again.'));
    } finally {
      setSocialBusy(null);
    }
  };

  // ─── Handle Sign In ─────────────────────────────────────────────────────────
  const handleSignIn = async (values: SignInForm) => {
    setApiError('');
    setApiSuccess('');
    try {
      // Keyboards add a trailing space after an email suggestion ("name@co.com "): that used to fail as invalid.
      const email = values.email.trim().toLowerCase();
      const { data: { user: authUser }, error: signInError } = await signIn(email, values.password);
      if (signInError || !authUser) throw new Error(signInError || 'Login failed');
      mmkvAsyncStorage.setItem(LAST_EMAIL_KEY, email).catch(() => {});
      // Sign-in loader (not the splash again — owner 2026-11-23) while access and the home load.
      requestSignInLoader((authUser as any).full_name ?? (authUser as any).name ?? null);

      await resolveAndRedirect(authUser.id);
    } catch (err: any) {
      cancelSignInLoader(); // show the error on the form, not behind the loader
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('invalid login credentials')) {
        setApiError('Invalid email or password. Please check your credentials and try again.');
      } else if (msg.includes('email not confirmed')) {
        setApiError('Please verify your email address before signing in. Check your inbox for a verification link.');
      } else if (msg.includes('too many requests')) {
        setApiError('Too many login attempts. Please wait a few minutes before trying again.');
      } else if (msg.includes('network')) {
        setApiError('Network error. Please check your internet connection and try again.');
      } else {
        setApiError(friendlyError(err, 'Something went wrong. Please try again.'));
      }
      haptics.error();
    }
  };

  // ─── Handle Sign Up ─────────────────────────────────────────────────────────
  const handleSignUp = async (values: SignUpForm) => {
    setApiError('');
    setApiSuccess('');
    try {
      const result = await signUp(values.email.trim().toLowerCase(), values.password, values.fullName.trim());
      if (result?.session) {
        router.replace('/onboarding' as any);
      } else if (result?.user) {
        setApiSuccess('Account created! Please check your email inbox to verify your account before logging in.');
        signUpForm.reset();
      } else {
        throw new Error('Signup failed to return user data.');
      }
    } catch (err: any) {
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('already registered') || msg.includes('already exists')) {
        setApiError('An account with this email already exists. Try signing in instead.');
      } else if (msg.includes('too many requests')) {
        setApiError('Too many signup attempts. Please wait a few minutes before trying again.');
      } else {
        setApiError(friendlyError(err, 'Something went wrong. Please try again.'));
      }
      haptics.error();
    }
  };

  // ─── Handle Google OAuth ────────────────────────────────────────────────────
  const handleGoogleAuth = async () => {
    if (isBusy) return;
    setApiError('');
    setSocialBusy('google');
    try {
      const res = await authService.signInWithGoogle();
      if (res.error) throw new Error(res.error as any);
      // We don't fetch getUser() or resolveAndRedirect here.
      // The WebBrowser will close and the deep link (autopilot://callback) 
      // will be handled by app/callback/index.tsx which sets the session and redirects.
    } catch (err: any) {
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('network')) {
        setApiError('Network error. Please check your internet connection and try again.');
      } else {
        setApiError(friendlyError(err, 'Google sign-in failed.'));
      }
    } finally {
      setSocialBusy(null);
    }
  };

  const submit = authMode === 'signin' ? signInForm.handleSubmit(handleSignIn) : signUpForm.handleSubmit(handleSignUp);
  const switchMode = (m: AuthMode) => {
    // Keep a typed email when switching between Sign in and Request access (not the remembered one).
    if (m === 'signup') {
      const e = signInForm.getValues('email');
      if (e && e !== remembered && !signUpForm.getValues('email')) signUpForm.setValue('email', e);
    } else {
      const e = signUpForm.getValues('email');
      if (e && !signInForm.getValues('email')) signInForm.setValue('email', e);
    }
    setAuthMode(m);
    setApiError('');
    setApiSuccess('');
  };
  const openForm = (m: AuthMode) => {
    haptics.select();
    switchMode(m);
    setStage('form');
    if (m === 'signin' && signInForm.getValues('email')) setTimeout(() => focusPassword(), 450);
  };
  // Photos keep moving on the welcome screen only.
  useEffect(() => {
    if (stage === 'form' || typing || reduceMotion) return;
    const t = setInterval(() => setSlide((i) => (i + 1) % SLIDES.length), SLIDE_INTERVAL);
    return () => clearInterval(t);
  }, [stage, typing, reduceMotion]);
  // Android back on the form returns to the welcome screen.
  useEffect(() => {
    if (stage !== 'form') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setStage('welcome');
      return true;
    });
    return () => sub.remove();
  }, [stage]);
  // The form is a sheet over the photo: slides up from the bottom, and grows while typing.
  // While typing the brand tile (30 px above the sheet) must clear the status bar (audit 2026-12-09: it sat under the clock).
  const sheetTop = typing ? insets.top + 38 : Math.round(screenH * 0.2);
  const sheetY = useSharedValue(screenH);
  const sheetTopV = useSharedValue(sheetTop);
  useEffect(() => {
    sheetY.value = withTiming(stage === 'form' ? 0 : screenH, { duration: 340, easing: Easing.out(Easing.cubic) });
  }, [stage, screenH]);
  useEffect(() => {
    sheetTopV.value = withTiming(sheetTop, { duration: 220 });
  }, [sheetTop]);
  const sheetStyle = useAnimatedStyle(() => ({ top: sheetTopV.value, transform: [{ translateY: sheetY.value }] }));
  const welcomeStyle = useAnimatedStyle(() => ({ opacity: interpolate(sheetY.value, [0, screenH * 0.6], [0, 1], Extrapolation.CLAMP) }));
  // The sheet grows while the KEYBOARD is up, not while a field is focused: closing the keyboard with Back keeps the
  // focus, and the sheet used to stay tall over an empty white half (audit 2026-12-09).
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const fieldProps = { theme, isDark };
  const version = Constants.expoConfig?.version ?? Constants.nativeApplicationVersion ?? '';

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <View style={[styles.container, { backgroundColor: NIGHT }]}>
      {/* Light icons on the night photo. */}
      <StatusBar style="light" />
      <NightPhotos index={slide} still={reduceMotion} />
      <LinearGradient colors={['rgba(11,42,48,0.85)', 'rgba(11,42,48,0)']} style={[styles.shadeTop, { height: insets.top + 150 }]} pointerEvents="none" />
      <LinearGradient colors={['rgba(11,42,48,0)', 'rgba(11,42,48,0.88)', NIGHT]} locations={[0, 0.5, 1]} style={styles.shadeBottom} pointerEvents="none" />
      <View style={[styles.photoTop, { paddingTop: insets.top + 14 }]} pointerEvents="none">
        <AutopilotLogo size={34} variant="light" />
      </View>

      {/* ── Welcome ── */}
      {stage !== null ? (
        <Animated.View style={[styles.welcome, { paddingBottom: Math.max(insets.bottom, 16) + 14 }, welcomeStyle]} pointerEvents={stage === 'welcome' ? 'box-none' : 'none'}>
          <View style={styles.kicker}>
            <View style={styles.kickerDot} />
            <Text style={styles.kickerText}>Facilities management</Text>
          </View>
          <Text style={styles.heroTitle}>Your building,{'\n'}on autopilot</Text>
          <Text style={styles.heroSub}>Raise requests, book meeting rooms and keep your building running, all in one app.</Text>
          <View style={styles.dots}>
            {SLIDES.map((_, i) => (
              <View key={i} style={[styles.dotI, i === slide && styles.dotOn]} />
            ))}
          </View>
          <Pressable onPress={() => openForm('signin')} style={({ pressed }) => [styles.mint, pressed && { opacity: 0.9 }]} accessibilityRole="button">
            <Text style={styles.mintText}>Sign in</Text>
            <Ionicons name="arrow-forward" size={18} color={NIGHT} />
          </Pressable>
          <View style={styles.orRow}>
            <View style={styles.orLine} />
            <Text style={styles.orText}>or continue with</Text>
            <View style={styles.orLine} />
          </View>
          <View style={styles.socialRow}>
            <Pressable onPress={handleGoogleAuth} disabled={isBusy} style={({ pressed }) => [styles.socialPill, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel="Continue with Google">
              {socialBusy === 'google' ? <ActivityIndicator color={NIGHT} /> : <GoogleLogo size={20} />}
              <Text style={styles.socialPillText}>Google</Text>
            </Pressable>
            <Pressable onPress={handleZohoSignIn} disabled={isBusy} style={({ pressed }) => [styles.socialPill, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel="Continue with Zoho">
              {socialBusy === 'zoho' ? <ActivityIndicator color={NIGHT} /> : <ZohoLogo size={20} />}
              <Text style={styles.socialPillText}>Zoho</Text>
            </Pressable>
          </View>
          {/* Accounts need an admin's approval and most people are invited: a quiet link, not a second big button. */}
          <Pressable onPress={() => openForm('signup')} hitSlop={8} style={styles.newHere} accessibilityRole="button">
            <Text style={styles.newHereText}>
              New here? <Text style={{ color: MINT, fontFamily: 'Urbanist-Bold' }}>Request access</Text>
            </Text>
          </Pressable>
          {apiError !== '' && stage === 'welcome' ? <Text style={styles.welcomeError}>{apiError}</Text> : null}
          <Text style={styles.welcomeLegal}>
            By continuing you agree to our{' '}
            <Text style={{ color: MINT, fontFamily: 'Urbanist-SemiBold' }} onPress={() => router.push('/privacy-policy' as any)} accessibilityRole="link">
              Privacy Policy
            </Text>
            {version ? ` · v${version}` : ''}
          </Text>
        </Animated.View>
      ) : null}

      {/* ── Sign-in sheet ── */}
      <Animated.View style={[styles.sheetWrap, sheetStyle]} pointerEvents={stage === 'form' ? 'auto' : 'none'}>
        {/* Brand tile over the sheet edge, outside the scroll view so it is never clipped. */}
        <View style={styles.markTileWrap} pointerEvents="none">
          <View style={styles.markTile}>
            <AutopilotMark size={30} />
          </View>
        </View>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={[styles.sheet, { backgroundColor: theme.surface, paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
          <Pressable
            onPress={() => {
              Keyboard.dismiss();
              setStage('welcome');
            }}
            hitSlop={8}
            style={[styles.close, { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F1F3F5' }]}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Ionicons name="close" size={20} color={isDark ? theme.textSecondary : '#374151'} />
          </Pressable>

          <Text style={[styles.title, { color: theme.textPrimary }]}>
            {authMode === 'signup' ? 'Request access' : remembered ? 'Welcome back' : 'Sign in'}
          </Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            {authMode === 'signup'
              ? 'Your admin approves new accounts before you can start.'
              : 'Sign in to manage your buildings, tickets and teams.'}
          </Text>

          <ModeSwitch authMode={authMode} onSelect={switchMode} isDark={isDark} theme={theme} disabled={isBusy} />

          <View style={styles.form}>
            {authMode === 'signin' ? (
              <>
                <Controller
                  key="signin-email"
                  control={signInForm.control}
                  name="email"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      ref={emailRef}
                      label="Email"
                      right={
                        remembered && value === remembered ? (
                          <Pressable
                            onPress={() => {
                              signInForm.setValue('email', '');
                              signInForm.setValue('password', '');
                              setRemembered('');
                              setTimeout(() => emailRef.current?.focus(), 50);
                            }}
                            hitSlop={12}
                            accessibilityRole="button"
                          >
                            <Text style={[styles.link, { color: isDark ? MINT : TEAL_INK }]}>Not you? Use another email</Text>
                          </Pressable>
                        ) : undefined
                      }
                      iconName="mail-outline"
                      placeholder="name@company.com"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="emailAddress"
                      importantForAutofill="yes"
                      returnKeyType="next"
                      submitBehavior="submit"
                      onSubmitEditing={() => passwordRef.current?.focus()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
                <Controller
                  key="signin-password"
                  control={signInForm.control}
                  name="password"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      ref={passwordRef}
                      label="Password"
                      right={
                        <Pressable onPress={() => router.push('/forgot-password')} hitSlop={14} accessibilityRole="link">
                          <Text style={[styles.link, styles.linkLg, { color: isDark ? MINT : TEAL_INK }]}>Forgot password?</Text>
                        </Pressable>
                      }
                      iconName="lock-closed-outline"
                      placeholder="Your password"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      secure={!showPassword}
                      onToggleSecure={() => setShowPassword(!showPassword)}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="password"
                      textContentType="password"
                      importantForAutofill="yes"
                      returnKeyType="go"
                      onSubmitEditing={() => !isBusy && submit()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
              </>
            ) : (
              <>
                <Controller
                  key="signup-fullname"
                  control={signUpForm.control}
                  name="fullName"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      label="Full name"
                      iconName="person-outline"
                      placeholder="Your name"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      autoCapitalize="words"
                      autoComplete="name"
                      textContentType="name"
                      returnKeyType="next"
                      submitBehavior="submit"
                      onSubmitEditing={() => suEmailRef.current?.focus()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
                <Controller
                  key="signup-email"
                  control={signUpForm.control}
                  name="email"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      ref={suEmailRef}
                      label="Email"
                      iconName="mail-outline"
                      placeholder="name@company.com"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      textContentType="emailAddress"
                      returnKeyType="next"
                      submitBehavior="submit"
                      onSubmitEditing={() => suPasswordRef.current?.focus()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
                <Controller
                  key="signup-password"
                  control={signUpForm.control}
                  name="password"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      ref={suPasswordRef}
                      label="Password"
                      hint="At least 6 characters"
                      iconName="lock-closed-outline"
                      placeholder="Create a password"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      secure={!showPassword}
                      onToggleSecure={() => setShowPassword(!showPassword)}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="new-password"
                      textContentType="newPassword"
                      returnKeyType="next"
                      submitBehavior="submit"
                      onSubmitEditing={() => suConfirmRef.current?.focus()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
                <Controller
                  key="signup-confirmpassword"
                  control={signUpForm.control}
                  name="confirmPassword"
                  render={({ field: { onChange, onBlur, value }, fieldState: { error } }) => (
                    <Field
                      {...fieldProps}
                      ref={suConfirmRef}
                      label="Confirm password"
                      iconName="shield-checkmark-outline"
                      placeholder="Type it again"
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      secure={!showConfirmPassword}
                      onToggleSecure={() => setShowConfirmPassword(!showConfirmPassword)}
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="new-password"
                      textContentType="newPassword"
                      returnKeyType="go"
                      onSubmitEditing={() => !isBusy && submit()}
                      hasError={!!error}
                      error={error?.message}
                    />
                  )}
                />
              </>
            )}

            {apiError !== '' && (
              <View style={[styles.messageBox, { backgroundColor: theme.errorBg, borderColor: theme.errorBorder }]} accessibilityLiveRegion="polite">
                <Ionicons name="alert-circle" size={16} color={isDark ? theme.error : ERR_INK} style={{ marginRight: 8, marginTop: 1 }} />
                <Text style={[styles.messageText, { color: isDark ? theme.error : ERR_INK }]}>{apiError}</Text>
              </View>
            )}
            {apiSuccess !== '' && (
              <View style={[styles.messageBox, { backgroundColor: theme.successBg, borderColor: theme.successBorder }]} accessibilityLiveRegion="polite">
                <Ionicons name="checkmark-circle" size={16} color={theme.success} style={{ marginRight: 8, marginTop: 1 }} />
                <Text style={[styles.messageText, { color: theme.success }]}>{apiSuccess}</Text>
              </View>
            )}

            <Pressable
              style={({ pressed }) => [styles.primary, { backgroundColor: isDark ? MINT : NIGHT }, (isBusy || pressed) && { opacity: isBusy ? 0.7 : 0.88 }]}
              onPress={submit}
              disabled={isBusy}
              accessibilityRole="button"
              accessibilityState={{ disabled: isBusy, busy: isSignInLoading || isSignUpLoading }}
            >
              {isSignInLoading || isSignUpLoading ? (
                <>
                  <ActivityIndicator size="small" color={isDark ? NIGHT : '#FFFFFF'} />
                  <Text style={[styles.primaryText, isDark && { color: NIGHT }]}>{authMode === 'signin' ? 'Signing in…' : 'Sending request…'}</Text>
                </>
              ) : (
                <>
                  <Text style={[styles.primaryText, isDark && { color: NIGHT }]}>{authMode === 'signin' ? 'Sign in' : 'Request access'}</Text>
                  <Ionicons name="arrow-forward" size={18} color={isDark ? NIGHT : MINT} />
                </>
              )}
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={[styles.dividerLine, { backgroundColor: theme.border }]} />
              <Text style={[styles.dividerText, { color: theme.textTertiary }]}>or</Text>
              <View style={[styles.dividerLine, { backgroundColor: theme.border }]} />
            </View>

            <View style={{ gap: 10 }}>
              <ProviderButton
                label="Continue with Google"
                logo={<GoogleLogo />}
                onPress={handleGoogleAuth}
                busy={socialBusy === 'google'}
                disabled={isBusy}
                theme={theme}
                isDark={isDark}
              />
              <ProviderButton
                label="Continue with Zoho"
                logo={<ZohoLogo />}
                onPress={handleZohoSignIn}
                busy={socialBusy === 'zoho'}
                disabled={isBusy}
                theme={theme}
                isDark={isDark}
              />
            </View>
          </View>

          <Text style={[styles.legal, { color: theme.textTertiary }]}>
            By continuing you agree to our{' '}
            <Text style={{ color: isDark ? MINT : TEAL_INK, fontFamily: 'Urbanist-SemiBold' }} onPress={() => router.push('/privacy-policy' as any)} accessibilityRole="link">
              Privacy Policy
            </Text>
            .
          </Text>
          {version ? <Text style={[styles.version, { color: theme.textTertiary }]}>Autopilot {version}</Text> : null}
        </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  welcome: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 24 },
  kicker: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, backgroundColor: 'rgba(94,234,212,0.14)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, marginBottom: 14 },
  kickerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: MINT },
  kickerText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, color: '#99F6E4' },
  heroTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 38, lineHeight: 46, color: '#FFFFFF', letterSpacing: -0.6 },
  heroSub: { fontFamily: 'Urbanist-Medium', fontSize: 15, lineHeight: 21, color: 'rgba(255,255,255,0.78)', marginTop: 10 },
  dots: { flexDirection: 'row', gap: 6, marginTop: 18, marginBottom: 20 },
  dotI: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)' },
  dotOn: { width: 20, backgroundColor: '#FFFFFF' },
  mint: { height: 56, borderRadius: 16, backgroundColor: MINT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  mintText: { fontFamily: 'Urbanist-Bold', fontSize: 17, color: NIGHT },
  newHere: { alignSelf: 'center', marginTop: 16, paddingVertical: 6 },
  newHereText: { fontFamily: 'Urbanist-Medium', fontSize: 14, color: 'rgba(255,255,255,0.85)' },
  orRow: { flexDirection: 'row', alignItems: 'center', marginTop: 20, marginBottom: 12 },
  orLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.22)' },
  orText: { fontFamily: 'Urbanist-Medium', fontSize: 12, color: 'rgba(255,255,255,0.6)', marginHorizontal: 10 },
  socialRow: { flexDirection: 'row', gap: 12 },
  socialPill: { flex: 1, height: 50, borderRadius: 14, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  socialPillText: { fontFamily: 'Urbanist-Bold', fontSize: 15, color: NIGHT },
  welcomeError: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#FCA5A5', textAlign: 'center', marginTop: 12 },
  welcomeLegal: { fontFamily: 'Urbanist-Regular', fontSize: 12, color: 'rgba(255,255,255,0.55)', textAlign: 'center', marginTop: 16 },
  sheetWrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  close: { position: 'absolute', top: 12, left: 14, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  photos: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: '#0F2A2E' },
  shadeTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  shadeBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '72%' },
  photoTop: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
  caption: { position: 'absolute', left: 24, right: 24, bottom: 84 },
  captionTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 22, color: '#FFFFFF', letterSpacing: -0.3 },
  captionSub: { fontFamily: 'Urbanist-Medium', fontSize: 13, color: 'rgba(255,255,255,0.82)', marginTop: 2 },
  scrollContent: { flexGrow: 1 },
  sheet: {
    flexGrow: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 40,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 12,
  },
  markTileWrap: { position: 'absolute', top: -30, left: 0, right: 0, alignItems: 'center', zIndex: 3, elevation: 9 },
  markTile: {
    backgroundColor: '#FFFFFF',
    width: 60,
    height: 60,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 8,
  },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 24, textAlign: 'center', letterSpacing: -0.4 },
  subtitle: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 4, marginBottom: 18, paddingHorizontal: 12 },
  switch: { flexDirection: 'row', borderRadius: 14, padding: 4, marginBottom: 18 },
  switchPill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 11,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  switchTab: { flex: 1, alignItems: 'center', paddingVertical: 11 },
  switchText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  form: { gap: 14 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  link: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  linkLg: { fontSize: 14 },
  inputBox: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 14, paddingLeft: 14, height: 52 },
  input: { flex: 1, height: '100%', fontFamily: 'Urbanist-Medium', fontSize: 15, paddingVertical: 0 },
  eye: { paddingHorizontal: 14, height: '100%', justifyContent: 'center' },
  fieldError: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 2 },
  fieldErrorText: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  fieldHint: { fontFamily: 'Urbanist-Medium', fontSize: 12, marginLeft: 2 },
  messageBox: { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderRadius: 12, padding: 12 },
  messageText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 13, lineHeight: 18 },
  primary: { flexDirection: 'row', height: 54, borderRadius: 14, justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 4 },
  primaryText: { fontFamily: 'Urbanist-Bold', fontSize: 16, color: '#FFFFFF' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 2 },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
  dividerText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginHorizontal: 12 },
  provider: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, height: 50, borderRadius: 14, borderWidth: 1 },
  providerText: { fontFamily: 'Urbanist-SemiBold', fontSize: 15 },
  legal: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 20 },
  version: { fontFamily: 'Urbanist-Regular', fontSize: 11, textAlign: 'center', marginTop: 6 },
});
