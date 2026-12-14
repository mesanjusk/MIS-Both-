import { describe, expect, it } from 'vitest';
import { QUICK_ACTIONS, QUICK_LINKS, visibleQuickEntries } from './quickActions';

describe('navbar Quick menu', () => {
  it('keeps the labels stored in saved hide preferences', () => {
    expect(QUICK_ACTIONS.map((a) => a.label)).toEqual(['Day Book', 'Send Email', 'UPI Payment', 'Cash & Bank', 'Attendance']);
    expect(QUICK_LINKS.map((l) => l.label)).toEqual(['Orders', 'Business', 'Post Print', 'Workflows', 'WhatsApp', 'Reports', 'Attendance', 'Dispatch']);
  });

  it('every entry has a destination', () => {
    for (const e of [...QUICK_ACTIONS, ...QUICK_LINKS]) expect(e.path, e.label).toBeTruthy();
  });

  it('drops entries hidden by admin, by the user, or switched-off pages', () => {
    const shown = visibleQuickEntries(QUICK_ACTIONS, {
      adminHidden: ['Day Book'],
      userHidden: ['Send Email'],
      isPageDisabled: (path) => path === QUICK_ACTIONS[3].path,
    }).map((a) => a.label);
    expect(shown).toEqual(['UPI Payment', 'Attendance']);
  });
});
