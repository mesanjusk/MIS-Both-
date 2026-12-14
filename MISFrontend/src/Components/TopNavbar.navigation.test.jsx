import { describe, expect, test } from 'vitest';
import { filterMenu, isSectionActive, shouldShowGlobalBack } from './TopNavbar';
import { ROUTES } from '../constants/routes';

describe('TopNavbar global back navigation', () => {
  test('hides the back button on Home and Dashboard aliases', () => {
    expect(shouldShowGlobalBack(ROUTES.HOME)).toBe(false);
    expect(shouldShowGlobalBack(ROUTES.DASHBOARD)).toBe(false);
  });

  test('shows the back button on ledger and other authenticated screens', () => {
    expect(shouldShowGlobalBack(ROUTES.LEDGER)).toBe(true);
    expect(shouldShowGlobalBack('/accounts/bank-reconciliation/example')).toBe(true);
    expect(shouldShowGlobalBack('/orders/board')).toBe(true);
  });
});

describe('TopNavbar quick find', () => {
  const entries = [
    { path: '/a', label: 'Day Book', trail: 'Money › Accounts & UPI' },
    { path: '/b', label: 'Ledger', trail: 'Money › Account Reports' },
    { path: '/c', label: 'All Orders', trail: 'Orders › Orders Reports' },
  ];

  test('returns everything for an empty query', () => {
    expect(filterMenu(entries, '  ')).toHaveLength(3);
  });

  test('matches every term against label and trail', () => {
    expect(filterMenu(entries, 'money led').map((e) => e.path)).toEqual(['/b']);
    expect(filterMenu(entries, 'ORDERS').map((e) => e.path)).toEqual(['/c']);
  });
});

describe('TopNavbar active section', () => {
  test('a dropdown is active when the current page is one of its items', () => {
    const section = { items: [{ path: '/reports/orders' }] };
    expect(isSectionActive(section, '/reports/orders/123')).toBe(true);
    expect(isSectionActive(section, '/reports/ordersx')).toBe(false);
  });

  test('a direct link is active only on its own path', () => {
    expect(isSectionActive({ directPath: '/home', items: [] }, '/home')).toBe(true);
    expect(isSectionActive({ directPath: '/home', items: [] }, '/home/x')).toBe(false);
  });
});
