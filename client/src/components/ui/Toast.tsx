import React, { createContext, useCallback, useContext } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import { useToast as useAstryxToast } from '@astryxdesign/core/Toast';
import { Button as AstryxButton } from '@astryxdesign/core/Button';

export interface NotifyOptions {
  uniqueID?: string;
  actionLabel?: string;
  onAction?: () => void;
  duration?: number;
}

interface ToastContextValue {
  notify: (
    message: string,
    type?: 'success' | 'error' | 'info',
    options?: NotifyOptions
  ) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const showToast = useAstryxToast();

  const notify = useCallback(
    (
      message: string,
      type: 'success' | 'error' | 'info' = 'success',
      options?: NotifyOptions
    ) => {
      const body =
        type === 'error' ? (
          message
        ) : (
          <span className="inline-flex items-center gap-2">
            {type === 'success' ? (
              <CheckCircle2
                className="w-4 h-4 shrink-0 text-[var(--accent-emerald)]"
                aria-hidden="true"
              />
            ) : (
              <Info
                className="w-4 h-4 shrink-0 text-[var(--accent-gold)]"
                aria-hidden="true"
              />
            )}
            <span>{message}</span>
          </span>
        );

      let dismiss: (() => void) | undefined;
      dismiss = showToast({
        body,
        type: type === 'error' ? 'error' : 'info',
        isAutoHide: true,
        autoHideDuration:
          options?.duration ?? (type === 'error' ? 6000 : 4200),
        uniqueID: options?.uniqueID,
        endContent:
          options?.actionLabel && options?.onAction ? (
            <AstryxButton
              size="sm"
              variant="ghost"
              label={options.actionLabel}
              onClick={() => {
                options.onAction?.();
                dismiss?.();
              }}
            />
          ) : undefined,
      });
    },
    [showToast]
  );

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast deve ser usado dentro de ToastProvider');
  return ctx;
}
