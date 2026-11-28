import { cn } from "@/lib/utils";

/**
 * Large glowing moon: warm cratered disc, twelve tapered rays and a soft halo.
 * The body follows the theme's primary colour (currentColor); craters and sheen
 * are painted with light/dark overlays so they stay visible on any theme.
 */
export function MoonArt({ className }: { className?: string }) {
  const rays = Array.from({ length: 12 }, (_, i) => {
    const rad = ((i * 360) / 12 - 90) * (Math.PI / 180);
    const long = i % 2 === 0;
    const inner = 60;
    const outer = long ? 94 : 82;
    const half = long ? 3.2 : 2.4;
    const nx = Math.cos(rad);
    const ny = Math.sin(rad);
    const px = -ny;
    const py = nx;
    const bx = 100 + nx * inner;
    const by = 100 + ny * inner;
    return {
      key: i,
      opacity: long ? 0.9 : 0.55,
      points: `${bx + px * half},${by + py * half} ${100 + nx * outer},${100 + ny * outer} ${bx - px * half},${by - py * half}`,
    };
  });

  const craters = [
    { cx: 80, cy: 80, r: 11, o: 0.34 },
    { cx: 120, cy: 96, r: 7, o: 0.28 },
    { cx: 96, cy: 124, r: 5.5, o: 0.3 },
    { cx: 124, cy: 70, r: 4, o: 0.24 },
    { cx: 66, cy: 112, r: 4.5, o: 0.22 },
  ];

  return (
    <svg viewBox="0 0 200 200" className={cn("moon-art shrink-0", className)} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="burpo-moon-halo">
          <stop offset="26%" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.2" />
          <stop offset="80%" stopColor="currentColor" stopOpacity="0.07" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="burpo-moon-body" cx="38%" cy="32%" r="74%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
          <stop offset="62%" stopColor="currentColor" stopOpacity="0.96" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.82" />
        </radialGradient>
        <radialGradient id="burpo-moon-sheen" cx="36%" cy="30%" r="62%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
          <stop offset="70%" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id="burpo-moon-disc">
          <circle cx="100" cy="100" r="54" />
        </clipPath>
      </defs>

      <circle cx="100" cy="100" r="100" fill="url(#burpo-moon-halo)" />

      <g fill="currentColor" className="moon-rays">
        {rays.map((r) => (
          <polygon key={r.key} points={r.points} opacity={r.opacity} />
        ))}
      </g>

      <circle cx="100" cy="100" r="54" fill="url(#burpo-moon-body)" />
      <circle cx="100" cy="100" r="54" fill="url(#burpo-moon-sheen)" />
      <circle cx="100" cy="100" r="54" className="moon-wash" fill="#fffaf2" />
      <circle cx="100" cy="100" r="54" fill="none" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" />

      <g clipPath="url(#burpo-moon-disc)">
        {craters.map((c) => (
          <g key={`${c.cx}-${c.cy}`}>
            <circle cx={c.cx} cy={c.cy} r={c.r} fill="#0b0b0b" opacity={c.o * 0.45} />
            <circle cx={c.cx - 0.8} cy={c.cy - 0.8} r={c.r * 0.86} fill="#fff6e8" opacity={c.o} />
          </g>
        ))}
      </g>
    </svg>
  );
}
