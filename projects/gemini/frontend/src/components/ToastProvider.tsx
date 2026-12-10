import { useCallback, useRef, useState, type ReactNode } from "react";
import { ToastContext, type ShowToast } from "../lib/toastContext";

interface ToastState {
  message: string;
  isError: boolean;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const show = useCallback<ShowToast>((message, isError = false, ms = 4000) => {
    setToast({ message, isError });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), ms);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <div className={"toast" + (toast.isError ? " error" : "")} role="status">
          {toast.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}
