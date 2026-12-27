import { useLayoutEffect, useState, useSyncExternalStore } from "react";

export const appearances = ["system", "light", "dark"] as const;
export type Appearance = (typeof appearances)[number];
export const palettes = {
  evergreen: "Evergreen",
  classic: "Clay",
  lavender: "Lavender",
  monochrome: "Lunar",
  arctic: "Arctic",
  croft: "Croft",
  bishop: "Bishop",
} as const;
export type Palette = keyof typeof palettes;
const systemQuery = "(prefers-color-scheme: dark)";

function subscribe(change: () => void) {
  const systemTheme = matchMedia(systemQuery);
  systemTheme.addEventListener("change", change);
  return () => systemTheme.removeEventListener("change", change);
}

export function useTheme() {
  const [appearance, setAppearance] = useState<Appearance>(() => {
    const saved = localStorage.getItem("byteday:theme");
    return saved === "light" || saved === "dark" ? saved : "system";
  });
  const [palette, setPalette] = useState<Palette>(() => {
    const saved = localStorage.getItem("byteday:palette");
    return (
      Object.keys(palettes).find((key): key is Palette => key === saved) ??
      "evergreen"
    );
  });
  const systemDark = useSyncExternalStore(
    subscribe,
    () => matchMedia(systemQuery).matches,
  );
  const dark = appearance === "system" ? systemDark : appearance === "dark";

  useLayoutEffect(() => {
    const root = document.documentElement;
    const next = dark ? "dark" : "light";
    if (root.dataset.theme === next && root.dataset.palette === palette) return;
    const animate =
      root.hasAttribute("data-theme") &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.classList.toggle("theme-fade", animate);
    root.dataset.theme = next;
    root.dataset.palette = palette;
    if (!animate) return;
    const timeout = window.setTimeout(
      () => root.classList.remove("theme-fade"),
      750,
    );
    return () => {
      clearTimeout(timeout);
      root.classList.remove("theme-fade");
    };
  }, [dark, palette]);

  function choose(next: Appearance) {
    localStorage.setItem("byteday:theme", next);
    setAppearance(next);
  }
  function choosePalette(next: Palette) {
    localStorage.setItem("byteday:palette", next);
    setPalette(next);
  }
  return { appearance, dark, choose, palette, choosePalette };
}
