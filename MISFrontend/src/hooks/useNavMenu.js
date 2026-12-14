import { useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { PRIMARY_NAV, itemsForSection } from '../constants/sidebarMenu';
import { normalizeRoleKey } from '../constants/roles';
import { visibleSectionItems } from '../constants/navVisibility';
import { useNavCustomize, isTopNavItemVisible, isMenuItemVisible } from './useNavCustomize';
import { usePageToggles } from './usePageToggles';
import { useModuleConfig } from './useModuleConfig';

/**
 * Group a flat list of section items back under their original group labels,
 * preserving order. The group labels are permission keys, so they are shown as
 * sub-headings inside a section rather than renamed.
 */
export function groupItems(items) {
  const groups = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.label === item.groupLabel) last.items.push(item);
    else groups.push({ label: item.groupLabel, items: [item] });
  }
  return groups;
}

/** Whether `pathname` is `path` itself or a page underneath it. */
export const pathMatches = (pathname, path) =>
  Boolean(path) && (pathname === path || pathname.startsWith(`${path}/`));

/**
 * The application menu, resolved for the signed-in user.
 *
 * The top navbar (desktop), the mobile menu drawer and the quick-find dialog
 * all render from this one list, so they cannot disagree about what a user
 * may open. Each entry runs through the same visibility rule the route guards
 * use, plus the admin's and the user's own hidden-item preferences.
 */
export function useNavMenu() {
  const { permissions, userGroup } = useAuth();
  const { prefs } = useNavCustomize();
  const { isPageDisabled } = usePageToggles();
  const moduleConfig = useModuleConfig();

  const roleKey = normalizeRoleKey(userGroup || localStorage.getItem('User_group') || '');

  return useMemo(() => {
    const allowedGroups = permissions?.sidebarGroups || [];
    const adminHiddenSections = permissions?.topNavHidden || [];
    const adminHiddenItems = permissions?.leftHidden || [];
    const context = { roleKey, allowedGroups, isPageDisabled, moduleConfig };

    return PRIMARY_NAV.filter((def) => {
      // A heading is hidden if it, or any older dropdown name it replaced, was
      // hidden — consolidating the menu must not un-hide what someone hid.
      const names = [def.label, ...(def.legacy || [])];
      if (names.some((name) => adminHiddenSections.includes(name))) return false;
      return names.every((name) => isTopNavItemVisible(prefs, name));
    })
      .map((def) => {
        const items = visibleSectionItems(itemsForSection(def.section), context).filter(
          (item) => !adminHiddenItems.includes(item.path) && isMenuItemVisible(prefs, item.path),
        );
        return { ...def, items, groups: groupItems(items) };
      })
      .filter((def) => def.directPath || def.items.length);
  }, [permissions, prefs, roleKey, isPageDisabled, moduleConfig]);
}
