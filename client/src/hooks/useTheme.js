import { useEffect, useState } from 'react';

const STORAGE_KEY = 'theme';

function isDarkSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark';
  } catch {
    return false;
  }
}

export function useTheme() {
  const [dark, setDark] = useState(isDarkSaved);

  useEffect(() => {
    const theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    const desk = getComputedStyle(document.documentElement).getPropertyValue('--desk').trim();
    if (desk) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', desk);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // The theme still changes, only not for the next visit.
    }
  }, [dark]);

  return { dark, toggleTheme: () => setDark((isDark) => !isDark) };
}
