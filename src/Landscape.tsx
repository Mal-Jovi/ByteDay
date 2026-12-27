import { useEffect, useRef } from "react";

import { IllustratedLandscape } from "./IllustratedLandscape";
import type { Palette } from "./useTheme";

const artwork = {
  classic: {
    sun: "#e25430",
    ink: "#393d3555",
    light: {
      sky: "#eae7dc",
      ridges: [
        "#c8c6b9",
        "#aaada1",
        "#898f84",
        "#676e64",
        "#414a43",
        "#252c29",
      ],
    },
    dark: {
      sky: "#292a26",
      ridges: [
        "#636359",
        "#525349",
        "#41443d",
        "#363933",
        "#272b27",
        "#171a17",
      ],
    },
  },
  evergreen: {
    sun: "#198458",
    ink: "#35353555",
    light: {
      sky: "#eff3f8",
      ridges: [
        "#d5d5d5",
        "#aeaeae",
        "#858585",
        "#595959",
        "#2e2e2e",
        "#000000",
      ],
    },
    dark: {
      sky: "#222222",
      ridges: [
        "#767676",
        "#595959",
        "#434343",
        "#303030",
        "#181818",
        "#000000",
      ],
    },
  },
  lavender: {
    sun: "#b687bc",
    ink: "#74627c55",
    light: {
      sky: "#f1eaf2",
      ridges: [
        "#dbcfdf",
        "#c4b5ce",
        "#ab98b9",
        "#8a7899",
        "#64546f",
        "#453b4f",
      ],
    },
    dark: {
      sky: "#302837",
      ridges: [
        "#756580",
        "#63546f",
        "#53445f",
        "#45374f",
        "#34293e",
        "#261d2d",
      ],
    },
  },
  monochrome: {
    ink: "#36363655",
    light: {
      sky: "#d5d5d5",
      ridges: [
        "#cecece",
        "#b1b1b1",
        "#939393",
        "#737373",
        "#4c4c4c",
        "#292929",
      ],
    },
    dark: {
      sky: "#242424",
      ridges: [
        "#676767",
        "#555555",
        "#464646",
        "#373737",
        "#292929",
        "#181818",
      ],
    },
  },
};

// The caller clips to the lunar disc. Coordinates here are in lunar radii.
function drawMoon(ctx: CanvasRenderingContext2D, dark: boolean) {
  const surface = ctx.createLinearGradient(-1, 1, 0.8, -0.8);
  surface.addColorStop(0, "#acacac");
  surface.addColorStop(1, "#fafafa");
  ctx.fillStyle = surface;
  ctx.fillRect(-1, -1, 2, 2);
  for (const [x, y, radius] of [
    [0.33, -0.56, 0.13],
    [0.68, -0.29, 0.09],
    [0.46, 0.03, 0.18],
    [0.78, 0.16, 0.055],
    [0.29, 0.42, 0.08],
    [0.55, 0.56, 0.11],
  ]) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#909090";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 0.85);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 0.026;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(-0.62, -0.18, 1.02, 1.06, 0, 0, Math.PI * 2);
  ctx.fillStyle = dark ? "#323232" : "#b3b3b3";
  ctx.fill();
}

// A lavender spike is a tapered stack of paired buds on a gently curved stem.
function drawLavender(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dark: boolean,
  random: () => number,
) {
  const scale = Math.min(h, w * 0.32);
  const clusters = Math.max(3, Math.ceil(w / (scale * 0.92)));
  const stem = dark ? "#796586" : "#53445c";
  const petals = dark ? ["#ad8abc", "#c6a5d2"] : ["#80568f", "#a878b7"];
  for (let cluster = 0; cluster < clusters; cluster++) {
    const center = ((cluster + 0.25 + random() * 0.5) * w) / clusters;
    const height = (0.38 + random() * 0.5) * scale;
    for (let spike = 0; spike < 7; spike++) {
      const spread = (spike - 3) / 3;
      const baseX = center + spread * scale * 0.12;
      const tipX = baseX + (spread * 0.27 + random() * 0.08) * scale;
      const tipY =
        h - height * (1 - Math.abs(spread) * 0.35) * (0.8 + random() * 0.2);
      const length = h - tipY;
      ctx.strokeStyle = stem;
      ctx.lineWidth = Math.max(0.85, scale * 0.009);
      ctx.beginPath();
      ctx.moveTo(baseX, h);
      ctx.quadraticCurveTo(baseX, h - length * 0.3, tipX, tipY);
      ctx.stroke();

      ctx.save();
      ctx.translate(tipX, tipY);
      ctx.rotate(Math.atan2(tipX - baseX, length * 0.7));
      const head = length * 0.39;
      for (let tier = 0; tier < 6; tier++) {
        const size = head * (0.065 + tier * 0.011);
        for (const side of [-1, 1]) {
          ctx.fillStyle = petals[side === -1 ? 0 : 1];
          ctx.beginPath();
          ctx.ellipse(
            side * size * 0.65,
            (head * tier) / 5,
            size * 0.65,
            size * 1.55,
            side * 0.54,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }
}

// Draw the landscape at the panel's actual pixel density. Fixed seed keeps the
// ridgelines and paper grain stable across theme changes and window resizes.
export function Landscape({ palette }: { palette: Palette }) {
  if (palette === "arctic" || palette === "croft" || palette === "bishop")
    return <IllustratedLandscape scene={palette} />;
  return (
    <>
      <LandscapeLayer dark={false} palette={palette} />
      <LandscapeLayer dark palette={palette} />
    </>
  );
}
function LandscapeLayer({
  dark,
  palette,
}: {
  dark: boolean;
  palette: keyof typeof artwork;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!,
      ctx = el.getContext("2d")!;
    const colors = artwork[palette];
    const { sky, ridges } = dark ? colors.dark : colors.light;
    const draw = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const d = Math.min(2, devicePixelRatio);
      el.width = w * d;
      el.height = h * d;
      ctx.scale(d, d);
      let seed = 422;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const wide = w > h * 1.3;
      const x = w * (wide ? 0.75 : 0.59);
      const moonBanner = wide && palette === "monochrome";
      const y = h * (moonBanner ? 0.31 : wide ? 0.44 : 0.427);
      const r = Math.min(
        w * 0.205,
        h * (moonBanner ? 0.21 : wide ? 0.29 : 0.158),
      );
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      const line = (
        color: string,
        ax: number,
        ay: number,
        bx: number,
        by: number,
      ) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      };
      const ink = dark ? "#ffffff55" : colors.ink;
      for (const a of [1.27, 1.31, 1.84]) {
        ctx.beginPath();
        ctx.arc(x, y, r * a, 0, 7);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
      line(ink, x, y - r * 2.1, x, h);
      line(ink, 0, y, w, y);
      for (let i = 0; i < 144; i++) {
        const a = (Math.PI * i) / 72,
          l = i % 6 ? 1.3 : 1.34;
        line(
          ink,
          x + Math.cos(a) * r * 1.27,
          y + Math.sin(a) * r * 1.27,
          x + Math.cos(a) * r * l,
          y + Math.sin(a) * r * l,
        );
      }
      for (const [dx, dy] of [
        [-1.84, 0],
        [1.84, 0],
        [0, -1.84],
        [-1.2, -1.39],
        [1.2, -1.39],
      ]) {
        line(ink, x + dx * r - 5, y + dy * r, x + dx * r + 5, y + dy * r);
        line(ink, x + dx * r, y + dy * r - 5, x + dx * r, y + dy * r + 5);
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 7);
      ctx.clip();
      if (palette === "monochrome") {
        ctx.translate(x, y);
        ctx.scale(r, r);
        drawMoon(ctx, dark);
      } else {
        ctx.fillStyle = artwork[palette].sun;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
        ctx.fillStyle = sky;
        for (let i = 0; i < 19; i++)
          ctx.fillRect(
            x - r,
            y + r * (0.02 + i * 0.053),
            2 * r,
            0.55 + i * r * 0.0018,
          );
      }
      ctx.restore();
      ridges.forEach((color, i) => {
        const points = [...Array(2048)].map(() => random() - 0.5);
        const noise = (t: number) =>
          points[Math.floor(t)] * (1 - (t % 1)) +
          points[Math.floor(t) + 1] * (t % 1);
        ctx.fillStyle = color;
        for (let j = 0; j < w * d; j++) {
          const u = j / (w * d);
          let v =
            0.565 +
            i * 0.081 +
            0.058 * Math.sin(5 * u + i * 4) +
            0.033 * Math.cos(u * 10 - i * 2) +
            (i % 2 ? 1 : -1) * 0.14 * (u - 0.5);
          for (let k = 0; k < 9; k++)
            v += noise(u * 4 * 2 ** k) * 0.116 * 0.57 ** k;
          const top = h * v;
          ctx.fillRect(j / d, top, 1 / d, h);
        }
      });
      if (palette === "lavender") drawLavender(ctx, w, h, dark, random);
      const img = ctx.getImageData(0, 0, el.width, el.height);
      for (let j = 0; j < img.data.length; j += 4) {
        const grain = (random() - 0.5) * (img.data[j] < 160 ? 29 : 16);
        for (let k = 0; k < 3; k++) img.data[j + k] += grain;
      }
      ctx.putImageData(img, 0, 0);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => observer.disconnect();
  }, [dark, palette]);
  return (
    <canvas
      className={dark ? "landscape-dark" : undefined}
      aria-hidden
      ref={ref}
    />
  );
}
