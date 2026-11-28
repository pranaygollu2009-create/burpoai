import { useEffect, useState } from "react";
import { getTheme, saveTheme, type Theme } from "@/lib/theme";

/**
 * Starts on "light" so the server and first client render agree (the real value
 * comes from localStorage/OS after mount), then keeps the stored choice in sync.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    setThemeState(getTheme());
  }, []);

  function toggle() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    saveTheme(next);
    setThemeState(next);
  }

  return { theme, toggle };
}
