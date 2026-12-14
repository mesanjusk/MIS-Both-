import { describe, expect, it } from 'vitest';

import { PRIMARY_NAV, SIDEBAR_GROUPS, itemsForSection } from './sidebarMenu';
import { ROUTES } from './routes';

/**
 * Where a menu entry lives decides whether anyone ever finds it.
 *
 * The top navbar is the application's only menu. Each heading in
 * `PRIMARY_NAV` opens every item whose `section` matches it, so an item with a
 * missing or misspelled section can only be reached by typing its URL.
 */

const SECTIONS = PRIMARY_NAV.map((def) => def.section);
const allItems = SIDEBAR_GROUPS.flatMap((group) => group.items);

describe('the top navbar', () => {
  it('has a unique section per heading', () => {
    expect(new Set(SECTIONS).size).toBe(SECTIONS.length);
  });

  it('gives every dropdown heading something to open', () => {
    for (const def of PRIMARY_NAV.filter((d) => !d.directPath)) {
      expect(itemsForSection(def.section).length, def.label).toBeGreaterThan(0);
    }
  });
});

describe('every menu item', () => {
  it('belongs to a top navbar section', () => {
    const orphans = allItems.filter((item) => !SECTIONS.includes(item.section)).map((item) => item.label);
    expect(orphans).toEqual([]);
  });

  it('has a path and a label', () => {
    for (const group of SIDEBAR_GROUPS) {
      for (const item of group.items) {
        expect(item.label, `${group.label} item`).toBeTruthy();
        expect(item.path, `${group.label} → ${item.label}`).toBeTruthy();
      }
    }
  });
});

describe('Business Reports', () => {
  it('sits under the Admin heading', () => {
    const paths = itemsForSection('admin').map((item) => item.path);
    expect(paths).toContain(ROUTES.REPORTS_BUSINESS);
  });

  it('appears exactly once in the whole menu', () => {
    expect(allItems.filter((item) => item.path === ROUTES.REPORTS_BUSINESS)).toHaveLength(1);
  });

  it('is restricted to Admin and Owner', () => {
    const entry = allItems.find((item) => item.path === ROUTES.REPORTS_BUSINESS);
    expect(entry.roles).toEqual(['Admin', 'Owner']);
    expect(entry.roles).not.toContain('all');
  });
});

describe('Item master pages', () => {
  it('are all reachable from the Production heading', () => {
    const paths = itemsForSection('production').map((item) => item.path);
    expect(paths).toEqual(expect.arrayContaining([ROUTES.ADD_ITEM, ROUTES.ADD_ITEM_GROUP, ROUTES.REPORTS_ITEMS]));
  });
});

describe('pages added to the menu', () => {
  it('lists Gmail Accounts under Admin', () => {
    expect(itemsForSection('admin').map((i) => i.path)).toContain(ROUTES.GMAIL_ACCOUNTS);
  });

  it('has no separate website, order board, task, email or call log pages', () => {
    const paths = SIDEBAR_GROUPS.flatMap((g) => g.items).map((i) => i.path);
    for (const gone of ['/website-orders', '/website-designs', '/website-items', '/orders/board',
      '/tasks/pending', '/gmail/history', '/gmail/compose', '/calllogs']) {
      expect(paths).not.toContain(gone);
    }
  });

  it('does not gate Gmail Accounts on the gmail module it configures', () => {
    const entry = SIDEBAR_GROUPS.flatMap((g) => g.items).find((i) => i.path === ROUTES.GMAIL_ACCOUNTS);
    expect(entry.module).toBeUndefined();
  });
});
