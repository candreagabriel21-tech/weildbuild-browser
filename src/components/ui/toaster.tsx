"use client"

import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"

// 10 seconds - matches TOAST_REMOVE_DELAY in use-toast.ts (the radix
// timer closes the toast with its slide-out animation; the remove queue
// then takes it out of state as a belt-and-braces guarantee).
const TOAST_DURATION_MS = 10000

export function Toaster() {
  const { toasts, dismiss } = useToast()

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast
            key={id}
            {...props}
            duration={TOAST_DURATION_MS}
            // v1.4.7: click ANYWHERE on a toast to close it - not just the
            // little x. (The x still works; action buttons close the toast
            // too, which radix already did by default.)
            onClick={() => dismiss(id)}
            style={{ cursor: "pointer", ...props.style }}
          >
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}