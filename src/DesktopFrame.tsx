import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus } from "@phosphor-icons/react/dist/csr/Minus";
import { Square } from "@phosphor-icons/react/dist/csr/Square";
import { CopySimple } from "@phosphor-icons/react/dist/csr/CopySimple";
import { X } from "./icons";

export function DesktopFrame({
  report,
}: {
  report: (message: string) => void;
}) {
  const [undecorated, setUndecorated] = useState(false);
  useEffect(() => {
    getCurrentWindow()
      .isDecorated()
      .then((value) => setUndecorated(value === false))
      .catch((e) => report(String(e)));
  }, [report]);
  return undecorated ? <WindowCaption report={report} /> : null;
}

function WindowCaption({ report }: { report: (message: string) => void }) {
  const [maximized, setMaximized] = useState(false);
  const [host, setHost] = useState<Element>(document.body);
  const appWindow = getCurrentWindow();
  useEffect(() => {
    const win = getCurrentWindow();
    let current = 0;
    const syncSize = async () => {
      const request = ++current;
      try {
        const value = await win.isMaximized();
        if (request === current) setMaximized(value);
      } catch (error) {
        if (request === current) report(String(error));
      }
    };
    void syncSize();
    window.addEventListener("resize", syncSize);
    // A modal makes the rest of the document inert. Keep the caption in the
    // active dialog's top layer so its controls still work while editing.
    const syncHost = () => {
      const dialogs = document.querySelectorAll("dialog:modal");
      setHost(dialogs[dialogs.length - 1] ?? document.body);
    };
    syncHost();
    const dialogs = new MutationObserver(syncHost);
    dialogs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    document.documentElement.classList.add("windows-frame");
    return () => {
      ++current;
      document.documentElement.classList.remove("windows-frame");
      window.removeEventListener("resize", syncSize);
      dialogs.disconnect();
    };
  }, [report]);

  const maximizeLabel = maximized ? "Restore window" : "Maximize window";
  const onError = (error: unknown) => report(String(error));
  return createPortal(
    <div className="window-caption" role="group" aria-label="Window controls">
      <div className="caption-drag" data-tauri-drag-region />
      <button
        aria-label="Minimize window"
        title="Minimize window"
        onClick={() => appWindow.minimize().catch(onError)}
      >
        <Minus />
      </button>
      <button
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={() => appWindow.toggleMaximize().catch(onError)}
      >
        {maximized ? <CopySimple /> : <Square />}
      </button>
      <button
        className="close-window"
        aria-label="Close window"
        title="Close window"
        onClick={() => appWindow.close().catch(onError)}
      >
        <X />
      </button>
    </div>,
    host,
  );
}
