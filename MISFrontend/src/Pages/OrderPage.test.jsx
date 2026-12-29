import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../apiClient';
import { AuthProvider } from '../context/AuthContext';
import OrderPage from './OrderPage';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const order = {
  _id: 'o1', Order_uuid: 'u-1', Order_Number: 1203, Customer_name: 'Ravi', stage: 'new_design', orderNote: 'Cards', Status: [{ Task: 'Design', Assigned: 'Sai', CreatedAt: '2026-12-29T10:00:00Z' }],
  Items: [{ Item: 'Box Wedding Card 001', Quantity: 100, Rate: 56.5, Amount: 5650, Remark: 'Lotus' }],
  website: { orderUuid: 'w-1', orderNumber: 'SK-261229-AAAA', placedAt: '2026-12-29T09:00:00Z', name: 'Ravi', mobile: '9000044444', estimate: 5650, lines: [{ title: 'Box Wedding Card 001', design: 'Lotus', qty: 100, artwork: true, photos: 2 }], news: [{ at: '2026-12-29T11:00:00Z', text: 'Customer approved the proof' }] },
};
let adapter;
beforeEach(() => {
  adapter = api.defaults.adapter;
  api.defaults.adapter = async (config) => {
    const reply = (status, data) => ({ status, statusText: '', headers: {}, config, data, request: {} });
    if (config.url === '/api/orders/u-1') return reply(200, order);
    if (config.url.startsWith('/api/orders/')) throw Object.assign(new Error('no'), { response: reply(404, {}) });
    return reply(200, { success: true, result: [] });
  };
});
afterEach(() => { api.defaults.adapter = adapter; cleanup(); });
const open = (path) => render(<AuthProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/orderUpdate/:id" element={<OrderPage />} /></Routes></MemoryRouter></AuthProvider>);

test('an order opened by its address shows that order, with what the website customer sent', async () => {
  open('/orderUpdate/u-1');
  expect(await screen.findByText('From sanjusk.in, SK-261229-AAAA')).toBeTruthy();
  expect(screen.getByText('1203')).toBeTruthy();
  expect(screen.getByText(/wording and design filled in, 2 photos/)).toBeTruthy();
  expect(screen.getByText(/Customer approved the proof/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Artwork and print file' }).getAttribute('href')).toBe('https://www.sanjusk.in/admin?tab=price-approval&order=w-1');
});

test('an unknown order says so', async () => {
  open('/orderUpdate/none');
  expect(await screen.findByText('This order was not found.')).toBeTruthy();
});
