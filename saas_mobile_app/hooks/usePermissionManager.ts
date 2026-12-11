import { useState, useCallback } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Camera } from 'expo-camera';
// Safely load expo-av (not available in generic Expo Go)
let AudioModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  AudioModule = require('expo-av')?.Audio || null;
} catch {
  AudioModule = null;
}
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { PermissionType } from '@/components/ui/PermissionPromptModal';

interface PermissionPromptState {
  visible: boolean;
  type: PermissionType;
  permanentlyDenied: boolean;
  featureName?: string;
  onGrantedCallback?: () => void;
}

export function usePermissionManager() {
  const [promptState, setPromptState] = useState<PermissionPromptState>({
    visible: false,
    type: 'camera',
    permanentlyDenied: false,
  });

  const requestPermission = useCallback(
    async (
      type: PermissionType,
      featureName?: string,
      onGranted?: () => void
    ): Promise<boolean> => {
      try {
        if (type === 'camera') {
          const { status, canAskAgain } = await Camera.getCameraPermissionsAsync();
          if (status === 'granted') {
            onGranted?.();
            return true;
          }
          if (canAskAgain) {
            const requested = await Camera.requestCameraPermissionsAsync();
            if (requested.status === 'granted') {
              onGranted?.();
              return true;
            }
          }
          // Show contextual modal
          setPromptState({
            visible: true,
            type: 'camera',
            permanentlyDenied: !canAskAgain,
            featureName,
            onGrantedCallback: onGranted,
          });
          return false;
        }

        if (type === 'photos') {
          const { status, canAskAgain } = await ImagePicker.getMediaLibraryPermissionsAsync();
          if (status === 'granted') {
            onGranted?.();
            return true;
          }
          if (canAskAgain) {
            const requested = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (requested.status === 'granted') {
              onGranted?.();
              return true;
            }
          }
          setPromptState({
            visible: true,
            type: 'photos',
            permanentlyDenied: !canAskAgain,
            featureName,
            onGrantedCallback: onGranted,
          });
          return false;
        }

        if (type === 'audio') {
          if (!AudioModule?.getPermissionsAsync) {
            onGranted?.();
            return true;
          }
          const { status, canAskAgain } = await AudioModule.getPermissionsAsync();
          if (status === 'granted') {
            onGranted?.();
            return true;
          }
          if (canAskAgain) {
            const requested = await AudioModule.requestPermissionsAsync();
            if (requested.status === 'granted') {
              onGranted?.();
              return true;
            }
          }
          setPromptState({
            visible: true,
            type: 'audio',
            permanentlyDenied: !canAskAgain,
            featureName,
            onGrantedCallback: onGranted,
          });
          return false;
        }

        if (type === 'location') {
          const { status, canAskAgain } = await Location.getForegroundPermissionsAsync();
          if (status === 'granted') {
            onGranted?.();
            return true;
          }
          if (canAskAgain) {
            const requested = await Location.requestForegroundPermissionsAsync();
            if (requested.status === 'granted') {
              onGranted?.();
              return true;
            }
          }
          setPromptState({
            visible: true,
            type: 'location',
            permanentlyDenied: !canAskAgain,
            featureName,
            onGrantedCallback: onGranted,
          });
          return false;
        }

        if (type === 'notifications') {
          const { status, canAskAgain } = await Notifications.getPermissionsAsync();
          if (status === 'granted') {
            onGranted?.();
            return true;
          }
          if (canAskAgain) {
            const requested = await Notifications.requestPermissionsAsync();
            if (requested.status === 'granted') {
              onGranted?.();
              return true;
            }
          }
          setPromptState({
            visible: true,
            type: 'notifications',
            permanentlyDenied: !canAskAgain,
            featureName,
            onGrantedCallback: onGranted,
          });
          return false;
        }

        return false;
      } catch (err) {
        console.warn('[usePermissionManager] Error checking permission:', err);
        return false;
      }
    },
    []
  );

  const handleGrant = useCallback(async () => {
    const { type, onGrantedCallback } = promptState;
    setPromptState((prev) => ({ ...prev, visible: false }));

    try {
      let granted = false;
      if (type === 'camera') {
        const res = await Camera.requestCameraPermissionsAsync();
        granted = res.status === 'granted';
      } else if (type === 'photos') {
        const res = await ImagePicker.requestMediaLibraryPermissionsAsync();
        granted = res.status === 'granted';
      } else if (type === 'audio') {
        const res = await AudioModule.requestPermissionsAsync();
        granted = res.status === 'granted';
      } else if (type === 'location') {
        const res = await Location.requestForegroundPermissionsAsync();
        granted = res.status === 'granted';
      } else if (type === 'notifications') {
        const res = await Notifications.requestPermissionsAsync();
        granted = res.status === 'granted';
      }

      if (granted && onGrantedCallback) {
        onGrantedCallback();
      }
    } catch (err) {
      console.warn('[usePermissionManager] Error requesting permission on grant:', err);
    }
  }, [promptState]);

  const handleDismiss = useCallback(() => {
    setPromptState((prev) => ({ ...prev, visible: false }));
  }, []);

  return {
    promptState,
    requestPermission,
    handleGrant,
    handleDismiss,
  };
}
