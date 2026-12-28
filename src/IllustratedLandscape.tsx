type Scene = "arctic" | "croft" | "bishop";
function Icefield() {
  const snowline =
    "M292 132 324 124 351 122 365 116 391 117 412 111 440 113 469 104 494 106 520 96 544 97 562 89 591 94 610 88 642 94 659 90 697 97 724 96 755 105 786 103 813 111 846 110 877 117 900 115";
  return (
    <>
      <circle cx="250" cy="98" r="12" fill="var(--edge)" />
      <path
        d="M0 123Q63 116 94 119T152 116Q185 111 213 116T267 115Q300 110 335 116L392 126H0Z"
        fill="var(--edge)"
      />
      <path
        d="M0 128Q77 119 137 124T266 123T400 127L900 119V240H0Z"
        fill="var(--panel)"
      />
      <path
        d={
          snowline +
          " V139L805 140 726 137 656 141 574 139 504 143 432 141 365 144 292 139Z"
        }
        fill="var(--edge)"
      />
      <path
        d={
          snowline +
          " L855 118 809 115 773 113 744 111 703 105 665 104 632 100 590 103 564 99 528 106 496 111 468 110 436 119 399 120 359 127Z"
        }
        fill="var(--paper)"
        stroke="var(--muted)"
        strokeWidth=".65"
      />
      <g fill="var(--muted)" opacity=".48">
        <path d="m364 125 13-2-4 9-1 10-11 1zM435 119l12-4-7 13-2 13-9 1zM526 107l16-4-6 13-1 23-17 2 6-17zM607 102l11-2-6 19 1 20-12 1 4-20zM693 105l14 1-8 13-1 19-14 1 6-18zM807 115l9-2-6 14 2 12-10 1z" />
      </g>
      <path
        d="m563 99 12-3 17-2-16 5-8 3-6 18-2 19-5 1 3-22z"
        fill="var(--accent)"
      />
      <g stroke="var(--muted)" opacity=".55" strokeWidth=".8" fill="none">
        <path d="m400 121-4 12 1 7m80-29-5 16-1 11m111-34-4 15 1 15m61-31-3 17 2 14m120-23-5 17 1 8m96-18-4 13" />
      </g>
      <path
        d="m300 142 64 4 71-3 74 2 72-4 96 2 51-3 98 3 74-2v3l-93 3-87-3-57 4-83-4-79 5-68-3-79 3z"
        fill="var(--edge)"
        opacity=".8"
      />
      <g fill="var(--paper)" stroke="var(--edge)" strokeWidth=".8">
        <path d="m92 147 22-5 16 1 12 4-29 2zm155 10 30-5 32 3 10 3-49 2zm399 4 24-5 29 2 8 3-36 2z" />
      </g>
      <path
        d="m539 145 29-2 24 1-35 2zm-22 7 22-1 17 1-30 1z"
        fill="var(--accent)"
        opacity=".55"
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
        <Icefield />
      ) : scene === "croft" ? (
        <Survey />
      ) : (
        <Rooftops />
      )}
    </svg>
  );
}
