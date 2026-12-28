import { useId } from "react";
type Scene = "arctic" | "croft" | "bishop";
function PolarSky() {
  const sky = useId();
  const veil = useId();
  const ribbon =
    "M-50 146C118 138 139 75 285 93S454 164 555 106 652 61 723 76 842 104 955 44";
  return (
    <>
      <defs>
        <linearGradient
          id={sky}
          x2="0"
          y2="1"
          gradientUnits="objectBoundingBox"
        >
          <stop stopColor="var(--panel)" />
          <stop offset="1" stopColor="var(--paper)" />
        </linearGradient>
        <linearGradient id={veil} x1="0" x2="1" y1=".35" y2=".68">
          <stop stopColor="var(--sun)" stopOpacity=".1" />
          <stop offset=".28" stopColor="var(--polar-glow)" />
          <stop offset=".52" stopColor="var(--sun)" stopOpacity=".4" />
          <stop offset=".72" stopColor="var(--polar-glow)" />
          <stop offset="1" stopColor="var(--sun)" stopOpacity=".15" />
        </linearGradient>
      </defs>
      <rect width="900" height="240" fill={`url(#${sky})`} />
      {Array.from({ length: 28 }, (_, i) => (
        <path
          key={i}
          d={ribbon}
          transform={`translate(${i * 0.74} ${-i * 1.03})`}
          fill="none"
          stroke={`url(#${veil})`}
          strokeWidth="2"
          opacity={0.65 * (1 - i / 28) ** 2}
        />
      ))}
      <path
        d="M0 152Q80 144 128 148T252 147 384 149 493 145 630 147 755 144 900 142V240H0Z"
        fill="var(--edge)"
      />
      <path
        d="M0 125 53 131 88 130 116 136 166 140 194 147 260 151 310 155 380 157 0 166Z"
        fill="var(--polar-shore)"
      />
      <path
        d="m900 117-63 7-38 9-42 3-37 10-57 6-71 5 119 1 189-7z"
        fill="var(--polar-shore)"
      />
      <path
        d="m0 170 224-11 81 1-198 9zm450-9 161-4-57 4-79 2zm246 9 204-13v4z"
        fill="var(--paper)"
        opacity=".75"
      />
      <path
        d="m337 156 71-2 42 1-87 2zm-9 6 94-3 25 1-93 3z"
        fill="var(--polar-glow)"
        opacity=".6"
      />
    </>
  );
}
function Survey() {
  return (
    <>
      {[
        [430, 123, 1],
        [40, 198, 0.65],
        [875, 32, 0.8],
      ].map(([x, y, size]) => (
        <g
          key={x}
          transform={`translate(${x} ${y}) scale(${size})`}
          fill="none"
          stroke="var(--muted)"
        >
          {Array.from({ length: 18 }, (_, i) => (
            <path
              key={i}
              transform={`scale(${0.17 + i * 0.128})`}
              vectorEffect="non-scaling-stroke"
              strokeWidth={i % 5 === 0 ? 1.25 : 0.7}
              opacity={i % 5 === 0 ? 0.85 : 0.55}
              d="M-129 -10 C-141 -45 -78 -42 -45 -61 S25 -96 59 -64 69 -34 107 -20 129 29 90 41 45 35 20 57 -38 69 -60 43 -117 41 -129 -10Z"
            />
          ))}
        </g>
      ))}
      <g
        transform="translate(430 123)"
        stroke="var(--accent)"
        fill="var(--paper)"
        strokeWidth="2"
      >
        <circle r="6" />
        <path d="M-13 0h8m10 0h8M0-13v8m0 10v8" />
      </g>
    </>
  );
}
function Rooftops() {
  return (
    <>
      <path
        fill="var(--edge)"
        d="M0 130V92h48V77h39v27h49V70h55v24h53V61h38v21h67v19h53V65h50v17h49V60h35v27h52v14h56V69h61v24h49V60h35v22h61v16h50V71h50v91H0Z"
      />
      <path
        fill="var(--roof-back, var(--muted))"
        d="M0 240V128l63-32 58 31 45-19V91h14v11l32-13 58 32 64-42 46 34 68-45 30 19V64h13v32l41 28 74-39 68 40 58-33 64 34 52-26 62 26v114Z"
      />
      <path
        fill="var(--roof-front, var(--ink))"
        d="M0 240v-76l90-41 81 42 75-33 72 26 109-61 97 54 83-36 82 46 75-38 71 36 65-29v110Z"
      />
      <path
        fill="var(--sun)"
        d="M414 125h10v10h-10zm13 0h10v10h-10zm-13 13h10v10h-10zm13 0h10v10h-10z"
      />
    </>
  );
}
export function IllustratedLandscape({ scene }: { scene: Scene }) {
  return (
    <svg
      className="illustrated-landscape"
      viewBox="0 0 900 240"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <rect width="900" height="240" fill="var(--paper)" />
      {scene === "arctic" ? (
        <PolarSky />
      ) : scene === "croft" ? (
        <Survey />
      ) : (
        <Rooftops />
      )}
    </svg>
  );
}
