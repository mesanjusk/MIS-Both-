import { describe, expect, it } from 'vitest';
import { QUICK_ACTIONS, QUICK_LINKS, QUICK_PAGES, visibleQuickEntries } from './quickActions';

describe('navbar Quick menu', () => {
  it('keeps the labels stored in saved hide preferences', () => {
    expect(QUICK_ACTIONS.map((a) => a.label)).toEqual(['Day Book', 'UPI Payment', 'Cash & Bank', 'Attendance']);
    expect(QUICK_LINKS.map((l) => l.label)).toEqual(['Orders', 'Business', 'Post Print', 'Workflows', 'WhatsApp', 'Reports', 'Attendance', 'Dispatch']);
  });

  it('every entry has a destination', () => {
    for (const e of [...QUICK_ACTIONS, ...QUICK_LINKS]) expect(e.path, e.label).toBeTruthy();
  });

  it('drops entries hidden by admin, by the user, or switched-off pages', () => {
    const shown = visibleQuickEntries(QUICK_ACTIONS, {
      adminHidden: ['Day Book'],
      userHidden: ['UPI Payment'],
      isPageDisabled: (path) => path === QUICK_ACTIONS[2].path,
    }).map((a) => a.label);
    expect(shown).toEqual(['Attendance']);
  });
});

describe('Quick menu "More pages" (former footer)', () => {
  it('keeps the labels stored in footerHidden preferences', () => {
    expect(QUICK_PAGES.map((p) => p.label)).toEqual([
      'Home', 'Orders', 'Attendance', 'WhatsApp', 'Day Book', 'SOP Tasks',
      'Account Book', 'Business', 'Post Print', 'Invoices', 'UPI Payment', 'Reports', 'Customers', 'Items',
    ]);
  });

  it('drops duplicates of earlier sections and pages blocked for the user', () => {
    const shown = visibleQuickEntries(QUICK_PAGES.slice(0, 3), {
      excludePaths: new Set([QUICK_PAGES[0].path]),
      isPathBlocked: (path) => path === QUICK_PAGES[1].path,
    }).map((p) => p.label);
    expect(shown).toEqual(['Attendance']);
  });
});
