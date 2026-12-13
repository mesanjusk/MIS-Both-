import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../../apiClient.js';
import WebsiteDetailsButton from './WebsiteDetailsButton';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const view = {
  itemUuid: 'new-uuid', revision: 0, status: 'published', editableMaster: false, hasProfile: false, groupName: 'Cards',
  basic: { title: 'Wedding Invite', description: 'From MIS', category: 'g1', subcategory: '', unit: 'Nos', quantityPricing: [] },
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
    if (config.method === 'post' && config.url === '/api/items/addItem') return reply(201, { success: true, result: { Item_uuid: 'new-uuid' } });
    if (config.method === 'get' && config.url === '/api/website-items/new-uuid') return reply(200, { success: true, result: view });
    if (config.method === 'put') return reply(200, { success: true, result: { ...view, revision: 1, status: JSON.parse(config.data).status } });
    return reply(404, {});
  };
});
afterEach(() => { api.defaults.adapter = originalAdapter; cleanup(); });

describe('Website details button on Add Item', () => {
  test('details chosen before saving are saved for the new item after Save Item', async () => {
    render(<MemoryRouter><WebsiteDetailsButton newItem={{ Item_name: 'Wedding Invite', itemType: 'finished_item', description: 'From MIS' }} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /website details/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide from sanjusk.in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText(/hidden from website · saved with the item/);

    // The Add Item screen's own save:
    const res = await api.post('/api/items/addItem', { Item_name: 'Wedding Invite' });
    expect(res.status).toBe(201);
    await waitFor(() => expect(calls.some((c) => c.method === 'put')).toBe(true));
    const put = calls.find((c) => c.method === 'put');
    expect(put.url).toBe('/api/website-items/new-uuid');
    expect(JSON.parse(put.data)).toMatchObject({ status: 'hidden', basic: { description: 'From MIS' } });
  });

  test('nothing extra is saved when the button was not used', async () => {
    render(<MemoryRouter><WebsiteDetailsButton newItem={{ Item_name: 'X', itemType: 'finished_item' }} /></MemoryRouter>);
    await api.post('/api/items/addItem', { Item_name: 'X' });
    expect(calls.map((c) => c.method)).toEqual(['post']);
  });

  test('hidden for raw materials', () => {
    render(<MemoryRouter><WebsiteDetailsButton newItem={{ Item_name: 'Paper', itemType: 'raw_material' }} /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /website details/i })).toBeNull();
  });
});
