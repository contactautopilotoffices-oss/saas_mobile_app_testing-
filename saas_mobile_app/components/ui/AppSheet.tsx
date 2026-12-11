/**
 * AppSheet — drop-in bottom sheet for the app's `<Modal transparent animationType="slide">` sheets.
 *
 * What it does for you:
 *  - backdrop FADES while the sheet SLIDES (separate UI-thread animations; the dim
 *    layer no longer slides up with the sheet)
 *  - closes on backdrop tap, Android back (onRequestClose) and a swipe down on the
 *    handle/header (all disabled with `dismissible={false}`)
 *  - avoids the keyboard on iOS and Android (edge-to-edge: the modal is translucent,
 *    KeyboardAvoidingView 'padding' on both platforms)
 *  - pads the bottom safe area (dropped while the keyboard is up)
 *  - keeps rendering its last content during the exit animation, so callers can
 *    clear their selected item in the same tick as closing
 *  - scrollable body with keyboardShouldPersistTaps="handled" (one tap on Save works
 *    with the keyboard open); sticky `footer` for action buttons
 *  - optional title/subtitle + 44pt close IconButton; Android toast host inside
 *
 * Props:
 *   visible, onClose                       required
 *   title?, subtitle?, headerRight?        header (close × shown when title is set; override with showClose)
 *   footer?                                sticky area under the body (e.g. Save button)
 *   scrollable? (true)                     false → children rendered in a plain View (bring your own FlatList)
 *   dismissible? (true)                    backdrop / back / swipe close
 *   height?                                fixed sheet height (e.g. '80%' for a list); default hugs content
 *   maxHeight? ('92%')                     cap; content scrolls beyond it
 *   contentContainerStyle?, style?, scrollProps?, onClosed? (after exit animation), testID?
 *
 * Swap a Modal for AppSheet:
 *   - <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
 *   -   <View style={styles.backdrop}><View style={styles.sheet}>
 *   -     <View style={styles.header}><Text>Edit</Text><TouchableOpacity onPress={close}>×</TouchableOpacity></View>
 *   -     <ScrollView>{form}</ScrollView>
 *   -     <Button onPress={save} />
 *   -   </View></View>
 *   - </Modal>
 *   + <AppSheet visible={open} onClose={close} title="Edit" footer={<Button onPress={save} />}>
 *   +   {form}
 *   + </AppSheet>
 *   Delete the old backdrop/sheet/header/KeyboardAvoidingView wrappers and their styles.
 *   Render it unconditionally (`visible={!!item}`), not `{item && <Modal/>}`, so it can animate out.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  ScrollView,
  ScrollViewProps,
  StyleSheet,
  StyleProp,
  ViewStyle,
  DimensionValue,
  KeyboardAvoidingView,
  Keyboard,
  BackHandler,
  Platform,
  useWindowDimensions,
  LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import IconButton from './IconButton';
import { AppToast } from './AppToast';

export interface AppSheetProps {
  visible: boolean;
  onClose: () => void;
  children?: React.ReactNode;
  title?: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  showClose?: boolean;
  footer?: React.ReactNode;
  scrollable?: boolean;
  dismissible?: boolean;
  height?: DimensionValue;
  maxHeight?: DimensionValue;
  contentContainerStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  scrollProps?: Partial<ScrollViewProps>;
  onClosed?: () => void;
  testID?: string;
}

const OPEN = { duration: 300, easing: Easing.out(Easing.cubic) };
const CLOSE = { duration: 220, easing: Easing.in(Easing.cubic) };

type Snapshot = Pick<AppSheetProps, 'children' | 'title' | 'subtitle' | 'headerRight' | 'footer'>;

export function AppSheet(props: AppSheetProps) {
  const {
    visible,
    onClose,
    showClose,
    scrollable = true,
    dismissible = true,
    height,
    maxHeight = '92%',
    contentContainerStyle,
    style,
    scrollProps,
    onClosed,
    testID,
  } = props;

  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();

  const [mounted, setMounted] = useState(false);
  const [keyboardUp, setKeyboardUp] = useState(false);

  const progress = useSharedValue(0); // 0 = hidden, 1 = open
  const sheetH = useSharedValue(winH);
  const drag = useSharedValue(0);
  const needsOpen = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  // (e) keep the last visible content while sliding out
  const snapshot = useRef<Snapshot>({});
  if (visible) {
    snapshot.current = {
      children: props.children,
      title: props.title,
      subtitle: props.subtitle,
      headerRight: props.headerRight,
      footer: props.footer,
    };
  }
  const { children, title, subtitle, headerRight, footer } = snapshot.current;

  const finishClose = useCallback(() => {
    setMounted(false);
    onClosedRef.current?.();
  }, []);

  useEffect(() => {
    if (visible) {
      drag.value = 0;
      if (!mounted) {
        needsOpen.current = true; // open once the sheet has measured itself
        setMounted(true);
      } else {
        progress.value = withTiming(1, OPEN); // re-opened mid-close
      }
    } else if (mounted) {
      needsOpen.current = false;
      Keyboard.dismiss();
      progress.value = withTiming(0, CLOSE, (finished) => {
        if (finished) runOnJS(finishClose)();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEvt, () => setKeyboardUp(true));
    const s2 = Keyboard.addListener(hideEvt, () => setKeyboardUp(false));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, [mounted]);

  useEffect(() => {
    if (!mounted || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dismissible) {
        onClose();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [mounted, visible, dismissible, onClose]);

  const onSheetLayout = (e: LayoutChangeEvent) => {
    sheetH.value = e.nativeEvent.layout.height;
    if (needsOpen.current) {
      needsOpen.current = false;
      progress.value = withTiming(1, OPEN);
    }
  };

  const requestClose = () => {
    if (dismissible) onClose();
  };

  // Swipe down on the handle / header to dismiss.
  const pan = Gesture.Pan()
    .enabled(dismissible)
    .activeOffsetY(8)
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > 110 || e.velocityY > 900) {
        runOnJS(onClose)();
      } else {
        drag.value = withSpring(0, { damping: 22, stiffness: 260 });
      }
    });

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value * (1 - Math.min(drag.value / (sheetH.value || 1), 1) * 0.6),
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * (sheetH.value + 40) + drag.value }],
  }));

  const hasHeader = !!title || !!subtitle || !!headerRight || showClose === true;
  const closeVisible = showClose ?? !!title;
  const bottomPad = keyboardUp ? 12 : Math.max(insets.bottom, 12) + 8;

  const body = scrollable ? (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, contentContainerStyle]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      showsVerticalScrollIndicator={false}
      bounces={false}
      {...scrollProps}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flexBody, height != null && { flex: 1 }, contentContainerStyle]}>{children}</View>
  );

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={requestClose}
      testID={testID}
    >
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
        </Animated.View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.kav, { paddingTop: insets.top + 8 }]}
          pointerEvents="box-none"
        >
          <Animated.View
            onLayout={onSheetLayout}
            accessibilityViewIsModal
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
                maxHeight,
                paddingBottom: footer ? 0 : bottomPad,
              },
              height != null && { height },
              style,
              sheetStyle,
            ]}
          >
            <GestureDetector gesture={pan}>
              <View collapsable={false}>
                <View style={styles.handleRow}>
                  <View
                    style={[
                      styles.handle,
                      { backgroundColor: isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.18)' },
                    ]}
                  />
                </View>
                {hasHeader && (
                  <View style={styles.header}>
                    <View style={styles.headerText}>
                      {!!title && (
                        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
                          {title}
                        </Text>
                      )}
                      {!!subtitle && (
                        <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={2}>
                          {subtitle}
                        </Text>
                      )}
                    </View>
                    {headerRight}
                    {closeVisible && (
                      <IconButton
                        icon="close"
                        variant="tinted"
                        size={20}
                        color={colors.textSecondary}
                        accessibilityLabel="Close"
                        onPress={onClose}
                        style={styles.close}
                      />
                    )}
                  </View>
                )}
              </View>
            </GestureDetector>

            {body}

            {footer ? (
              <View
                style={[
                  styles.footer,
                  {
                    paddingBottom: bottomPad,
                    borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
                  },
                ]}
              >
                {footer}
              </View>
            ) : null}
          </Animated.View>
        </KeyboardAvoidingView>

        {Platform.OS === 'android' && <AppToast />}
      </GestureHandlerRootView>
    </Modal>
  );
}

export default AppSheet;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.5)' },
  kav: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    flexShrink: 1,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  handleRow: { alignItems: 'center', paddingTop: 8, paddingBottom: 4 },
  handle: { width: 40, height: 5, borderRadius: 3 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 20,
    paddingRight: 12,
    paddingBottom: 8,
    minHeight: 48,
  },
  headerText: { flex: 1 },
  title: { fontSize: 18, fontFamily: 'Urbanist-Bold' },
  subtitle: { fontSize: 13, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  close: { marginLeft: 4 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 16 },
  flexBody: { flexShrink: 1 },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
