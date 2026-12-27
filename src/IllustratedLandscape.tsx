type Scene = "arctic" | "croft" | "bishop";
function Icefield() {
  return (
    <>
      <path
        d="M0 154 140 109 194 126 320 68 370 104 449 44 527 116 608 83 740 134 824 102 900 129 V240 H0Z"
        fill="var(--edge)"
      />
      <path
        d="m194 143 126-75-40 62 90-26 79-60-26 74 40 27 64-29 81-33-26 50 74 26z"
        fill="var(--muted)"
      />
      <path d="m449 44-36 80 21-9-14 33 31-46-20 6z" fill="var(--sun)" />
      <path
        d="M0 162 185 152 326 158 482 142 631 156 790 151 900 140 V240 H0Z"
        fill="var(--panel)"
      />
      <path
        d="m0 163 208-8 66 3-164 5zm356-8 112-10 76 4-79-1zm242 10 172-10 78 4-168 6z"
        fill="var(--muted)"
        opacity=".55"
      />
      <path d="m386 172 84-6 45 1-106 6z" fill="var(--accent)" />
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
        <Icefield />
      ) : scene === "croft" ? (
        <Survey />
      ) : (
        <Rooftops />
      )}
    </svg>
  );
}
