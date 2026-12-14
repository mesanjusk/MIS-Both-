import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';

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

// Individual menu entries a user has hidden. Stored under `leftHidden` for
// compatibility with preferences saved when these items lived in a left rail.
export const isMenuItemVisible = (prefs, path) =>
  !(prefs.leftHidden || []).includes(path);

export const isRightActionVisible = (prefs, label) =>
  !(prefs.rightActionsHidden || []).includes(label);

export const isRightLinkVisible = (prefs, label) =>
  !(prefs.rightLinksHidden || []).includes(label);

export const isTopNavItemVisible = (prefs, label) =>
  !(prefs.topNavHidden || []).includes(label);

export const isFooterLinkVisible = (prefs, label) =>
  !(prefs.footerHidden || []).includes(label);

/**
 * Right sidebar & footer are opt-in: hidden by default until
 * either an admin turns them on for a user, or the user turns them on for
 * themselves. Either source enabling it is enough to show it.
 */
export function useSidebarVisibility() {
  const { prefs } = useNavCustomize();
  const { permissions } = useAuth();

  return {
    rightSidebarEnabled: Boolean(permissions?.rightSidebarEnabled) || Boolean(prefs.rightSidebarOn),
    footerEnabled: Boolean(permissions?.footerEnabled) || Boolean(prefs.footerOn),
  };
}
