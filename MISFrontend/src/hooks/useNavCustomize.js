import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'nav_customize';
const EVENT = 'nav-customize-changed';

function read() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

export function useNavCustomize() {
  const [prefs, setPrefs] = useState(read);

  useEffect(() => {
    const handle = () => setPrefs(read());
    window.addEventListener(EVENT, handle);
    return () => window.removeEventListener(EVENT, handle);
  }, []);

  const save = useCallback((next) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { prefs, save };
}

// Individual top-navbar menu entries a user has hidden. A fresh key on purpose:
// the old `leftHidden` list belonged to the retired, off-by-default left rail,
// and reusing it hid pages (e.g. Items, Item Groups) from the navbar.
export const isMenuItemVisible = (prefs, path) =>
  !(prefs.menuHidden || []).includes(path);

export const isTopNavItemVisible = (prefs, label) =>
  !(prefs.topNavHidden || []).includes(label);
