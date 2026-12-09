"use client";

import { useEffect, useState } from "react";

export type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "riri-theme-mode";

export function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode>("light");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      const preferred: ThemeMode =
        saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)
          ? "dark"
          : "light";
      document.documentElement.setAttribute("data-theme", preferred);
      queueMicrotask(() => setTheme(preferred));
    } catch {
      // Ignore storage access issues
    }
  }, []);

  function toggleTheme() {
    const next: ThemeMode = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage access issues
    }
  }

  return (
    <button
      type="button"
      className="theme-toggle-btn"
      onClick={toggleTheme}
      aria-label={theme === "light" ? "切換至深色模式" : "切換至淺色模式"}
      title={theme === "light" ? "切換至深色模式" : "切換至淺色模式"}
    >
      <span className="theme-toggle-icon" aria-hidden="true">
        {theme === "light" ? "🌙" : "☀️"}
      </span>
      <span>{theme === "light" ? "深色" : "淺色"}</span>
    </button>
  );
}
