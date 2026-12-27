import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { native } from "./persistence";
import type { Palette } from "./useTheme";

export function useDockIcon(
  palette: Palette,
  dark: boolean,
  report: (message: string) => void,
) {
  const supported = native && navigator.platform.startsWith("Mac");
  const [useDefault, setUseDefault] = useState(
    () => localStorage.getItem("byteday:dock-default") === "true",
  );
  const [matchAppearance, setMatchAppearance] = useState(
    () => localStorage.getItem("byteday:dock-match") !== "false",
  );
  const iconPalette = useDefault ? null : palette;
  const iconDark = !useDefault && matchAppearance && dark;

  useEffect(() => {
    if (!supported) return;
    let current = true;
    invoke("set_dock_icon", { palette: iconPalette, dark: iconDark }).catch(
      (error) => {
        if (current) report(`Could not update the Dock icon: ${error}`);
      },
    );
    return () => {
      current = false;
    };
  }, [supported, iconPalette, iconDark, report]);

  if (!supported) return undefined;
  return {
    useDefault,
    matchAppearance,
    chooseDefault(value: boolean) {
      localStorage.setItem("byteday:dock-default", String(value));
      setUseDefault(value);
    },
    chooseMatch(value: boolean) {
      localStorage.setItem("byteday:dock-match", String(value));
      setMatchAppearance(value);
    },
  };
}

export function DockIconSettings({
  icon,
}: {
  icon: NonNullable<ReturnType<typeof useDockIcon>>;
}) {
  return (
    <fieldset className="dock-icon-settings">
      <legend>Dock icon</legend>
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={icon.useDefault}
          onChange={(event) => icon.chooseDefault(event.target.checked)}
        />
        Use default ByteDay icon
      </label>
      <label>
        <input
          type="checkbox"
          role="switch"
          disabled={icon.useDefault}
          checked={icon.matchAppearance}
          onChange={(event) => icon.chooseMatch(event.target.checked)}
        />
        Match light and dark appearance
      </label>
    </fieldset>
  );
}
