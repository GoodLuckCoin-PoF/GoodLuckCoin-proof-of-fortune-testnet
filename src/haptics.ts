import { useEffect } from 'react';

export function useButtonHaptics() {
  useEffect(() => {
    const press = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest('button, a.button, .navigation a');
      if (!control || control.matches('[disabled], [aria-disabled="true"]')) return;
      const feedback = window.Telegram?.WebApp?.HapticFeedback;
      if (feedback?.impactOccurred) feedback.impactOccurred('light');
      else navigator.vibrate?.(12);
    };
    document.addEventListener('pointerdown', press, { passive: true });
    return () => document.removeEventListener('pointerdown', press);
  }, []);
}
