import { useEffect, useState, useSyncExternalStore } from 'react';

type Theme = 'light' | 'dark';

const STORAGE_KEY = 'theme';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function subscribe(listener: () => void): () => void {
  systemDark.addEventListener('change', listener);
  return () => systemDark.removeEventListener('change', listener);
}

function loadChoice(): Theme | null {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : null;
}

// Follows the system until the visitor makes a choice, which is kept
export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const system: Theme = useSyncExternalStore(subscribe, () => systemDark.matches) ? 'dark' : 'light';
  const [choice, setChoice] = useState(loadChoice);
  const theme = choice ?? system;

  useEffect(() => document.documentElement.setAttribute('data-theme', theme), [theme]);

  function toggleTheme(): void {
    const next = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(STORAGE_KEY, next);
    setChoice(next);
  }
  return { theme, toggleTheme };
}
