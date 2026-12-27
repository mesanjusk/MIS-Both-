import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfirmFinalDialog } from './DesignFilesWidget';
import { clearConfirmOptionsCache } from './confirmOrderOptionsCache';
// The real MIS rules, so the dialog is tested against what the server does.
import { normalizeTable, choicesFor, quote } from '../../../../MISBackend/src/utils/itemPriceTable.js';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), assignees: vi.fn() }));
vi.mock('../../apiClient', () => ({ default: { get: api.get, post: api.post } }));
vi.mock('../../apiClient.js', () => ({ default: { get: api.get, post: api.post } }));
vi.mock('../../services/assigneeService', () => ({ fetchAssignees: api.assignees }));

const { table } = normalizeTable({
  mode: 'pack', sizeUnit: 'in',
  options: [{ name: 'Size' }, { name: 'Print Side' }, { name: 'GSM' }],
  rows: [
    { values: { size: '8 X 10', print_side: 'Front Back', gsm: '250' }, qty: 1000, rate: 3300, days: 3 },
    { values: { size: '8 X 10', print_side: 'Single Side', gsm: '250' }, qty: 1000, rate: 2200, days: 3 },
  ],
});

const finalFile = { fileId: 'final-1', fileName: 'Art Card Final.cdr', stageNumber: 5, matched: false };

beforeEach(() => {
  clearConfirmOptionsCache();
  vi.clearAllMocks();
  api.get.mockImplementation((url) => {
    if (url.includes('GetCustomerList')) return Promise.resolve({ data: { result: [
      { Customer_uuid: 'c-1', Customer_name: 'Acme Cards', Mobile: '' },
    ] } });
    if (url.includes('GetItemList')) return Promise.resolve({ data: { result: [
      { Item_uuid: 'art-1', Item_name: 'Art Card' },
      { Item_uuid: 'pen-1', Item_name: 'Pen' },
    ] } });
    if (url === '/api/item-prices/billing') return Promise.resolve({ data: { result: { cards: [], items: [
      { itemUuid: 'art-1', mode: 'pack', sizeUnit: 'in' },
    ] } } });
    return Promise.resolve({ data: { result: [] } });
  });
  api.post.mockImplementation((url, body) => {
    if (url === '/api/item-prices/choices') return Promise.resolve({ data: { result: choicesFor(table, body.values) } });
    if (url === '/api/item-prices/quote') return Promise.resolve({ data: { result: { ...quote(table, body), canChangeRate: false } } });
    if (url === '/api/design-files/confirm-final') return Promise.resolve({ data: { success: true, orderNumber: 77, orderUuid: 'o-1' } });
    return Promise.reject(new Error('unexpected ' + url));
  });
  api.assignees.mockResolvedValue({ data: { result: [] } });
});

describe('Confirm Final File → Create Order with an item that has options & prices', () => {
  it('asks the options, fills the price-list rate and sends the choice', async () => {
    const onSuccess = vi.fn();
    render(<ConfirmFinalDialog open file={finalFile} onClose={() => {}} onSuccess={onSuccess} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/items/GetItemList'));

    const customer = screen.getByRole('combobox', { name: /customer/i });
    fireEvent.change(customer, { target: { value: 'Acme' } });
    fireEvent.click(await screen.findByRole('option', { name: /Acme Cards/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Detailed Items' }));
    fireEvent.change(screen.getByPlaceholderText('Select item'), { target: { value: 'Art Card' } });

    const picker = await screen.findByTestId('line-price-choices');
    fireEvent.change(await within(picker).findByRole('combobox', { name: 'Size' }), { target: { value: '8 X 10' } });
    await waitFor(() => expect(within(picker).getByRole('combobox', { name: 'Print Side' })).not.toBeDisabled());
    fireEvent.change(within(picker).getByRole('combobox', { name: 'Print Side' }), { target: { value: 'Front Back' } });
    fireEvent.change(screen.getByPlaceholderText('Qty'), { target: { value: '1500' } });

    const rate = screen.getByRole('spinbutton', { name: 'Rate, row 1' });
    await waitFor(() => expect(rate).toHaveValue(3.3));
    expect(rate).toHaveAttribute('readonly');
    expect(screen.getByText('From price list')).toBeInTheDocument();
    expect(await screen.findByText(/₹4,950 · ₹3.3 each/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Create Order' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/design-files/confirm-final', expect.objectContaining({
      orderMode: 'items',
      items: [expect.objectContaining({
        itemName: 'Art Card', qty: 1500, rate: 3.3, amount: 4950,
        priceChoice: { values: { size: '8 X 10', print_side: 'Front Back', gsm: '250' } },
      })],
    })));
  });

  it('leaves an item without a price list as a typed rate', async () => {
    render(<ConfirmFinalDialog open file={finalFile} onClose={() => {}} onSuccess={() => {}} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/item-prices/billing', expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: 'Detailed Items' }));
    fireEvent.change(screen.getByPlaceholderText('Select item'), { target: { value: 'Pen' } });
    fireEvent.change(screen.getByPlaceholderText('Qty'), { target: { value: '10' } });
    const rate = screen.getByRole('spinbutton', { name: 'Rate, row 1' });
    fireEvent.change(rate, { target: { value: '5' } });
    expect(rate).not.toHaveAttribute('readonly');
    expect(screen.queryByTestId('line-price-choices')).not.toBeInTheDocument();
    expect(screen.getAllByText('₹50').length).toBeGreaterThan(0);
  });
});
