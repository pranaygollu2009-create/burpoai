import { Sun } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { cn } from "@/lib/utils";

/**
 * Crescent moon for the 18px toggle. The bite is cut with a mask and kept wide
 * (a 7.2u bite out of an 8.8u disc) so the notch survives at 18px, and only
 * three rays sit on the closed side — a full ring of rays reads as a sun at
 * this size.
 */
function GlowingMoon({ className }: { className?: string }) {
  const cx = 10.8;
  const cy = 12.4;
  const rays = [150, 190, 230].map((deg) => {
    const rad = (deg * Math.PI) / 180;
    return {
      deg,
      x1: cx + Math.cos(rad) * 9.6,
      y1: cy - Math.sin(rad) * 9.6,
      x2: cx + Math.cos(rad) * 12.2,
      y2: cy - Math.sin(rad) * 12.2,
    };
  });

  return (
    <svg viewBox="0 0 24 24" className={cn("shrink-0", className)} aria-hidden="true" focusable="false">
      <defs>
        <mask id="burpo-moon-bite">
          <rect width="24" height="24" fill="black" />
          <circle cx={cx} cy={cy} r="8.8" fill="white" />
          <circle cx="18.4" cy="6.6" r="7.2" fill="black" />
        </mask>
      </defs>
      <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        {rays.map((r) => (
          <line key={r.deg} x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} />
        ))}
      </g>
      <circle cx={cx} cy={cy} r="8.8" fill="currentColor" mask="url(#burpo-moon-bite)" />
    </svg>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const dark = theme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className={cn(
        "pixel-box flex shrink-0 items-center gap-1 whitespace-nowrap bg-card px-2 py-1 font-pixel text-xs transition-transform hover:-translate-y-0.5",
        className,
      )}
    >
      {dark ? (
        <GlowingMoon className="moon-icon size-[18px]" />
      ) : (
        <Sun className="size-[18px] shrink-0" />
      )}
      <span className="hidden sm:inline">{dark ? "Dark" : "Light"}</span>
    </button>
  );
}
