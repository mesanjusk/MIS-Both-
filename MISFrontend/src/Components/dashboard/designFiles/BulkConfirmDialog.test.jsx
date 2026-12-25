import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BulkConfirmDialog from './BulkConfirmDialog';
import { clearConfirmOptionsCache } from '../confirmOrderOptionsCache';
import { buildRow, fileTitle, rowPayload, rowProblem, suggestCustomer } from './bulkConfirmRows';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), assignees: vi.fn() }));
vi.mock('../../../apiClient', () => ({ default: { get: api.get, post: api.post } }));
vi.mock('../../../services/assigneeService', () => ({ fetchAssignees: api.assignees }));

const customers = [
  { Customer_uuid: 'c1', Customer_name: 'Sagrika', Mobile: '1' },
  { Customer_uuid: 'c2', Customer_name: 'Sagrika Hotel', Mobile: '9000000001' },
  { Customer_uuid: 'c3', Customer_name: 'Twin Name', Mobile: '3' },
  { Customer_uuid: 'c4', Customer_name: 'Twin Name', Mobile: '4' },
  { Customer_uuid: 't', Customer_name: 'Temp – Design File', Mobile: '' },
];
const vc = { fileId: 'f1', fileName: '1669 Sagrika Hotel VC.cdr', orderUuid: 'o1', orderNumber: 1669, customerName: 'Temp – Design File', archiveDate: '24.12.2026' };
const flex = { fileId: 'f2', fileName: 'Unknown Flex.cdr', archiveDate: '24.12.2026' };

beforeEach(() => {
  clearConfirmOptionsCache();
  vi.clearAllMocks();
  api.get.mockImplementation((url) => Promise.resolve({ data: { result: url.includes('Customer') ? customers : [{ Item_name: 'Visiting Card' }] } }));
  api.assignees.mockResolvedValue({ data: { result: [{ id: 'a1', name: 'Anand', type: 'payable', capabilities: ['printing'] }] } });
});
afterEach(() => cleanup());

describe('bulk confirm rules', () => {
  it('suggests the longest exact customer name and leaves the rest as the item', () => {
    expect(fileTitle('1669 - Sagrika Hotel VC.cdr')).toBe('Sagrika Hotel VC');
    expect(buildRow(vc, customers)).toMatchObject({ customer: { Customer_uuid: 'c2' }, item: 'VC', suggested: true });
    expect(suggestCustomer({ fileName: '5 Twin Name Flex.cdr' }, customers)).toBeNull();
    expect(suggestCustomer({ fileName: '5 Sagrikas Flex.cdr' }, customers)).toBeNull();
    expect(suggestCustomer({ fileName: '5 X.cdr', customerName: 'Sagrika' }, customers).Customer_uuid).toBe('c1');
  });

  it('posts a bill only when a rate is entered', () => {
    const row = buildRow(vc, customers);
    const names = new Set(['visiting card']);
    expect(rowProblem(row, names)).toBe('');
    expect(rowPayload({ ...row, qty: '100' })).toMatchObject({ orderMode: 'note', itemDetails: 'VC Qty 100', items: [], orderUuid: 'o1' });
    expect(rowProblem({ ...row, rate: '2', qty: '' }, names)).toMatch(/quantity/);
    expect(rowProblem({ ...row, rate: '2', qty: '5' }, names)).toMatch(/from the list/);
    const billed = { ...row, item: 'Visiting Card', rate: '2.5', qty: '100' };
    expect(rowPayload(billed)).toMatchObject({ orderMode: 'items', items: [{ itemName: 'Visiting Card', qty: 100, rate: 2.5, amount: 250 }] });
  });

  it('does not send two files for the same order', () => {
    const first = buildRow(vc, customers);
    const second = buildRow({ ...vc, fileId: 'f9' }, customers);
    expect(rowProblem(first, new Set(), [first, second])).toBe('');
    expect(rowProblem(second, new Set(), [first, second])).toMatch(/already in another row/);
  });
});

describe('BulkConfirmDialog', () => {
  it('confirms the ready rows one by one, keeps a failed row, and leaves incomplete rows alone', async () => {
    const onConfirmed = vi.fn();
    const second = { ...vc, fileId: 'f3', fileName: '1670 Sagrika Card.cdr', orderUuid: 'o3', orderNumber: 1670 };
    api.post
      .mockResolvedValueOnce({ data: { orderNumber: 1669, orderUuid: 'o1', renamed: true, newName: 'new.cdr', stage: 'print', printFolderName: '1669 Anand - Sagrika Hotel' } })
      .mockRejectedValueOnce({ response: { data: { message: 'Order #1670 is already confirmed.' } } });
    render(<BulkConfirmDialog files={[vc, second, flex]} onConfirmed={onConfirmed} onClose={vi.fn()} />);

    const incomplete = await screen.findByTestId('bulk-row-f2');
    expect(within(incomplete).getByText('Choose the customer')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByLabelText('Assign all to'));
    fireEvent.click(await screen.findByRole('option', { name: 'Anand' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm 2 orders' }));

    expect(await screen.findByText(/Order #1669 confirmed/)).toHaveTextContent('Printing/1669 Anand - Sagrika Hotel');
    expect(await screen.findByText('Order #1670 is already confirmed.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[0][1]).toMatchObject({ fileId: 'f1', customerUuid: 'c2', assigneeId: 'a1', fromArchive: true, stage: 'print' });
    expect(onConfirmed).toHaveBeenCalledTimes(1);
    expect(onConfirmed.mock.calls[0][0]).toMatchObject({ fileId: 'f1', orderNumber: 1669, customerName: 'Sagrika Hotel' });
    await waitFor(() => expect(screen.getByText(/1 confirmed · 1 ready · 1 need details/)).toBeInTheDocument());
  });

  it('keeps typed item text and lets it be cleared', async () => {
    render(<BulkConfirmDialog files={[vc]} onConfirmed={vi.fn()} onClose={vi.fn()} />);
    const item = await screen.findByLabelText('Item *');
    expect(item).toHaveValue('VC');
    fireEvent.change(item, { target: { value: '' } });
    expect(item).toHaveValue('');
    expect(screen.getByText('Enter the item')).toBeInTheDocument();
  });
});
