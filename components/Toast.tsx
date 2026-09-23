"use client";
// Backward-compat shim: old toast(msg, type) API over the new Feedback system.
// New code should import { ToastProvider, useToast } from "@/components/Feedback".
import {
  ToastProvider as FeedbackProvider,
  useToast as useFeedbackToast,
} from "@/components/Feedback";
import type { ReactNode } from "react";

export type ToastType = "success" | "error" | "info";

export function ToastProvider({ children }: { children: ReactNode }) {
  return <FeedbackProvider>{children}</FeedbackProvider>;
}

export const useToast = () => {
  const push = useFeedbackToast();
  const toast = (
    messageOrOpt: string | { title: string; body?: string; type?: ToastType },
    type: ToastType = "info"
  ) => {
    if (typeof messageOrOpt === "string") {
      push({ type, title: messageOrOpt });
    } else {
      push({
        type: messageOrOpt.type || type,
        title: messageOrOpt.title,
        body: messageOrOpt.body,
      });
    }
  };
  return { toast, push };
};
