import { createContext } from "react";

export type ShowToast = (message: string, isError?: boolean, ms?: number) => void;

export const ToastContext = createContext<ShowToast>(() => {});
