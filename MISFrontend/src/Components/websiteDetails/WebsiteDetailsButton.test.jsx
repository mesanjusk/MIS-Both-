import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../../apiClient.js';
import WebsiteDetailsButton from './WebsiteDetailsButton';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const view = {
  itemUuid: 'i-1', revision: 0, status: 'published', editableMaster: false, hasProfile: false, groupName: 'Cards',
  basic: { title: 'Visiting Card', description: 'From MIS', category: 'g1', subcategory: '', unit: 'Nos', quantityPricing: [] },
  displayMedia: { items: [] }, templateMedia: [], design: {}, production: {}, seo: {},
};

let calls;
let originalAdapter;
beforeEach(() => {
  calls = [];
  originalAdapter = api.defaults.adapter;
  api.defaults.adapter = async (config) => {
    calls.push({ method: config.method, url: config.url, data: config.data });
    const reply = (status, data) => ({ status, statusText: 'OK', headers: {}, config, data, request: {} });
    return reply(200, { success: true, result: config.method === 'put' ? { ...view, revision: 1, status: JSON.parse(config.data).status } : view });
  };
});
afterEach(() => { api.defaults.adapter = originalAdapter; cleanup(); });

test('an item is hidden from the website and its description is kept', async () => {
  render(<MemoryRouter><WebsiteDetailsButton itemUuid="i-1" itemName="Visiting Card" /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Item photos and show/hide' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Hide from sanjusk.in' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.some((c) => c.method === 'put')).toBe(true));
  const put = calls.find((c) => c.method === 'put');
  expect(put.url).toBe('/api/website-items/i-1');
  expect(JSON.parse(put.data)).toMatchObject({ status: 'hidden', basic: { description: 'From MIS' } });
});
