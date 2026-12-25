import { useLayoutEffect, useRef } from "react";

export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const opener = document.activeElement;
    modal.showModal();
    modal.querySelector<HTMLElement>("[data-first-field]")?.focus();
    return () => {
      if (modal.open) modal.close();
      // React can restore focus to a disappearing child during unmount.
      // Wait for the commit and avoid taking focus from a newer dialog.
      queueMicrotask(() => {
        if (
          opener instanceof HTMLElement &&
          opener.isConnected &&
          document.activeElement === document.body
        )
          opener.focus();
      });
    };
  }, []);
  return dialog;
}
