import React, { useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StyleProp,
  ViewStyle,
} from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Ionicons } from '@expo/vector-icons';
import * as haptics from '@/lib/haptics';

export interface SwipeAction {
  id: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  backgroundColor: string;
  color?: string;
  onPress: () => void;
}

export interface SwipeableCardProps {
  children: React.ReactNode;
  leftActions?: SwipeAction[];
  rightActions?: SwipeAction[];
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  enabled?: boolean;
}

/**
 * SwipeableCard — iOS / WhatsApp-style card with smooth left and right swipe actions.
 * Powered by ReanimatedSwipeable (RNGH v3 compatible).
 */
export default function SwipeableCard({
  children,
  leftActions,
  rightActions,
  style,
  containerStyle,
  enabled = true,
}: SwipeableCardProps) {
  const swipeableRef = useRef<SwipeableMethods>(null);

  if (!enabled || (!leftActions?.length && !rightActions?.length) || !ReanimatedSwipeable) {
    return <View style={style}>{children}</View>;
  }

  const renderActionTile = (
    action: SwipeAction,
    index: number,
    _isRight: boolean,
    methods?: SwipeableMethods
  ) => {
    const handlePress = () => {
      haptics.tap();
      methods?.close();
      swipeableRef.current?.close();
      action.onPress();
    };

    return (
      <View
        key={action.id || index}
        style={[
          styles.actionTileWrap,
          {
            backgroundColor: action.backgroundColor,
          },
        ]}
      >
        <TouchableOpacity
          style={styles.actionTileBtn}
          onPress={handlePress}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={action.label}
        >
          <Ionicons
            name={action.icon}
            size={20}
            color={action.color || '#FFFFFF'}
            style={styles.actionIcon}
          />
          <Text style={[styles.actionLabel, { color: action.color || '#FFFFFF' }]} numberOfLines={1}>
            {action.label}
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  const renderLeft = (
    _progress: any,
    _translation: any,
    methods: SwipeableMethods
  ) => {
    if (!leftActions?.length) return null;
    return (
      <View style={[styles.actionsRow, styles.actionsRowLeft, { width: leftActions.length * 75 }]}>
        {leftActions.map((action, idx) =>
          renderActionTile(action, idx, false, methods)
        )}
      </View>
    );
  };

  const renderRight = (
    _progress: any,
    _translation: any,
    methods: SwipeableMethods
  ) => {
    if (!rightActions?.length) return null;
    return (
      <View style={[styles.actionsRow, styles.actionsRowRight, { width: rightActions.length * 75 }]}>
        {rightActions.map((action, idx) =>
          renderActionTile(action, idx, true, methods)
        )}
      </View>
    );
  };

  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      friction={1.6}
      overshootLeft={false}
      overshootRight={false}
      overshootFriction={8}
      renderLeftActions={leftActions?.length ? renderLeft : undefined}
      renderRightActions={rightActions?.length ? renderRight : undefined}
      onSwipeableOpen={() => haptics.select()}
      containerStyle={[styles.swipeableContainer, containerStyle]}
      childrenContainerStyle={style}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  swipeableContainer: {
    overflow: 'hidden',
    borderRadius: 16,
    marginVertical: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    height: '100%',
  },
  actionsRowLeft: {
    justifyContent: 'flex-start',
  },
  actionsRowRight: {
    justifyContent: 'flex-end',
  },
  actionTileWrap: {
    width: 75,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionTileBtn: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  actionIcon: {
    marginBottom: 4,
  },
  actionLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textAlign: 'center',
    letterSpacing: 0.1,
  },
});
