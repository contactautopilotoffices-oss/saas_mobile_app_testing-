/**
 * Legacy <Toast visible message type /> used by a few older dashboards.
 * Audit 2026-11-20: those screens had their own toast look. This now hands the message to the
 * shared toast (lib/toast → components/ui/AppToast), so every message in the app looks the same.
 */
import { useEffect, useRef } from 'react';
import { toast } from '@/lib/toast';

export interface ToastProps {
  message: string;
  type: 'success' | 'error' | 'info';
  visible: boolean;
  onClose?: () => void;
  duration?: number;
}

export const Toast = ({ message, type, visible, onClose, duration = 3000 }: ToastProps) => {
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!visible || !message) {
      shown.current = null;
      return;
    }
    const key = `${type}:${message}`;
    if (shown.current === key) return;
    shown.current = key;
    toast[type](message);
    const t = setTimeout(() => onClose?.(), duration);
    return () => clearTimeout(t);
  }, [visible, message, type, duration, onClose]);
  return null;
};

export default Toast;
