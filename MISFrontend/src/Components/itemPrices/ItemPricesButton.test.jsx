import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import api from '../../apiClient.js';
import ItemPricesButton from './ItemPricesButton';
// The real MIS rules, so the screen is tested against what the server does.
import { normalizeTable, parsePastedTable, choicesFor, quote, publicTable } from '../../../../MISBackend/src/utils/itemPriceTable.js';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const PASTE = [
  'Paper Type\tgsm\tsize\tPrint Side\tPrinting Color\tLamination Type\tQuantity\trate\tDispatch Days',
  'Artcard\t250\t6 X 4\tSingle Side\tMulticolor-4-Color\tGloss\t1000\t600\t4',
  'Artcard\t250\t8 X 10\tSingle Side\tMulticolor-4-Color\tGloss\t1000\t2200\t3',
  'Artcard\t250\t6 X 4\tFront Back\tMulticolor-4-Color-FB\tGloss\t1000\t960\t4',
  'Artcard\t250\t8 X 10\tFront Back\tMulticolor-4-Color-FB\tGloss\t1000\t3300\t3',
].join('\n');

let calls;
let stored;
let originalAdapter;
beforeEach(() => {
  calls = [];
  stored = null;
  originalAdapter = api.defaults.adapter;
  api.defaults.adapter = async (config) => {
    const body = config.data ? JSON.parse(config.data) : {};
    calls.push({ method: config.method, url: config.url, body });
    const reply = (status, data) => {
      const res = { status, statusText: 'OK', headers: {}, config, data, request: {} };
      if (status >= 400) { const e = new Error('fail'); e.response = res; throw e; }
      return res;
    };
    if (config.url === '/api/items/m1') return reply(200, { success: true, result: { Item_uuid: 'art', Item_name: 'Art Card' } });
    if (config.url === '/api/item-prices/for-item/art' && config.method === 'get') {
      return reply(200, { success: true, result: { item: { itemUuid: 'art', name: 'Art Card' }, allowed: true, table: stored } });
    }
    if (config.url === '/api/item-prices/parse') {
      const out = parsePastedTable(body.text, body.mode);
      return out.error ? reply(400, { message: out.error }) : reply(200, { success: true, result: out });
    }
    const table = body.table ? normalizeTable(body.table).table : null;
    if (config.url === '/api/item-prices/choices') return reply(200, { success: true, result: choicesFor(table, body.values) });
    if (config.url === '/api/item-prices/quote') {
      const q = quote(table, body);
      return q.error ? reply(400, { message: q.error }) : reply(200, { success: true, result: q });
    }
    if (config.url === '/api/item-prices/check') return reply(200, { success: true, result: { errors: normalizeTable(body).errors } });
    if (config.url === '/api/items/addItem') return reply(201, { success: true, result: { Item_uuid: 'new1', Item_name: body.Item_name } });
    if (config.url === '/api/item-prices/for-item/new1' && config.method === 'put') {
      const { errors } = normalizeTable(body);
      return errors.length ? reply(400, { message: errors[0], errors }) : reply(201, { success: true, result: body });
    }
    if (config.url === '/api/item-prices/for-item/art' && config.method === 'put') {
      const { errors, table: t } = normalizeTable(body);
      if (errors.length) return reply(400, { message: errors[0], errors });
      stored = publicTable({ ...t, revision: 1, itemUuid: 'art' }, { withCost: true });
      return reply(201, { success: true, result: stored });
    }
    return reply(404, {});
  };
});
afterEach(() => { api.defaults.adapter = originalAdapter; cleanup(); });

describe('Options & prices on Edit Item', () => {
  test('paste an Excel price list, try a bill line, save', async () => {
    render(<ItemPricesButton itemId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Options & prices/ }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Pasted rows'), { target: { value: PASTE } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read pasted rows' }));
    await within(dialog).findByText(/4 rows read\. Printing Color follows Print Side/);
    expect(within(dialog).getByText('Price rows (4)')).toBeTruthy();
    // Size is asked first.
    expect(within(dialog).getAllByLabelText('Option name')[0].value).toBe('size');

    // Try it: size, then the rest narrow; quantity 1500 uses the 1000 rate per piece.
    const size = await within(dialog).findByLabelText(/1\. size \(in\)/);
    fireEvent.mouseDown(size);
    fireEvent.click(await screen.findByRole('option', { name: '8 X 10' }));
    // The list fills in once the size is known.
    await waitFor(() => expect(within(dialog).getByLabelText(/4\. Print Side/).getAttribute('aria-disabled')).not.toBe('true'), { timeout: 3000 });
    fireEvent.mouseDown(within(dialog).getByLabelText(/4\. Print Side/));
    fireEvent.click(await screen.findByRole('option', { name: 'Front Back' }));
    fireEvent.change(within(dialog).getByLabelText('Quantity'), { target: { value: '1500' } });
    await within(dialog).findByText(/₹4,950 for 1500 · ₹3\.3 per piece · dispatch 3 days/, {}, { timeout: 3000 });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save options & prices' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const put = calls.find((c) => c.method === 'put');
    expect(put.body).toMatchObject({ mode: 'pack', sizeUnit: 'in', expectedRevision: 0 });
    expect(put.body.rows).toHaveLength(4);
    expect(await screen.findByText(/4 price rows · Fixed rate per pack · Inches · asks size, Paper Type, gsm, Print Side, Lamination Type/)).toBeTruthy();
  }, 15000); // walks the whole dialog flow; slow CI runners need more than the 5s default

  test('save errors from MIS are shown in the dialog', async () => {
    render(<ItemPricesButton itemId="m1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Options & prices/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add row' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save options & prices' }));
    expect(await within(dialog).findByText(/Row 1: Size is empty\./)).toBeTruthy();
  });
});

describe('Options & prices on Add Item', () => {
  test('kept on screen, then saved for the new item once Save Item creates it', async () => {
    render(<ItemPricesButton newItem={{ Item_name: 'Art Card', itemType: 'finished_item' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Options & prices/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Pasted rows'), { target: { value: PASTE } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read pasted rows' }));
    await within(dialog).findByText(/4 rows read/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/4 price rows .* saved with the item/)).toBeTruthy();
    expect(calls.some((c) => c.method === 'put')).toBe(false);

    // The Add Item screen's own save creates the item; the prices follow.
    await api.post('/api/items/addItem', { Item_name: 'Art Card' });
    await waitFor(() => expect(calls.find((c) => c.url === '/api/item-prices/for-item/new1')).toBeTruthy());
    const put = calls.find((c) => c.url === '/api/item-prices/for-item/new1');
    expect(put.body).toMatchObject({ mode: 'pack', expectedRevision: 0 });
    expect(put.body.rows).toHaveLength(4);
  });

  test('not offered for raw materials or Wedding Card', () => {
    const { rerender } = render(<ItemPricesButton newItem={{ Item_name: 'Ink', itemType: 'raw_material' }} />);
    expect(screen.queryByRole('button', { name: /Options & prices/ })).toBeNull();
    rerender(<ItemPricesButton newItem={{ Item_name: 'Wedding Card', itemType: 'finished_item' }} />);
    expect(screen.queryByRole('button', { name: /Options & prices/ })).toBeNull();
  });
});
