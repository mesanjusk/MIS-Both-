import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../../apiClient.js';
import LinePriceChoices from './LinePriceChoices';
import {
  applyChoice, applyQuote, applyRateEdit, choicePayload, clearPricing, rateLocked, releaseRate,
  restorePriceListRate, seedPricing,
} from './linePricing';
// The real MIS rules, so the bill line is tested against what the server does.
import { normalizeTable, choicesFor, quote } from '../../../../MISBackend/src/utils/itemPriceTable.js';

const { table } = normalizeTable({
  mode: 'pack', sizeUnit: 'in',
  options: [{ name: 'Size' }, { name: 'Print Side' }, { name: 'GSM' }],
  rows: [
    { values: { size: '8 X 10', print_side: 'Front Back', gsm: '250' }, qty: 1000, rate: 3300, days: 3 },
    { values: { size: '8 X 10', print_side: 'Single Side', gsm: '250' }, qty: 1000, rate: 2200, days: 3 },
    { values: { size: '6 X 4', print_side: 'Front Back', gsm: '250' }, qty: 1000, rate: 960, days: 4 },
  ],
});
const keys = Object.fromEntries(table.options.map((o) => [o.name, o.key]));

let admin;
let originalAdapter;
beforeEach(() => {
  admin = false;
  originalAdapter = api.defaults.adapter;
  api.defaults.adapter = async (config) => {
    const body = config.data ? JSON.parse(config.data) : {};
    const reply = (status, data) => {
      const res = { status, statusText: 'OK', headers: {}, config, data, request: {} };
      if (status >= 400) { const e = new Error('fail'); e.response = res; throw e; }
      return res;
    };
    if (config.url === '/api/item-prices/choices') return reply(200, { success: true, result: choicesFor(table, body.values) });
    if (config.url === '/api/item-prices/quote') {
      const q = quote(table, body);
      return q.error ? reply(400, { message: q.error, noRow: Boolean(q.noRow), canChangeRate: admin }) : reply(200, { success: true, result: { ...q, canChangeRate: admin } });
    }
    return reply(404, {});
  };
});
afterEach(() => { api.defaults.adapter = originalAdapter; cleanup(); });

// A bill line as updateDelivery keeps it.
function Line() {
  const [line, setLine] = useState({ Item: 'Art Card', Quantity: 1500, Rate: 0, Amount: 0, Remark: '' });
  const [canChangeRate, setCanChangeRate] = useState(false);
  return (
    <div>
      <input aria-label="Qty" value={line.Quantity} onChange={(e) => setLine((l) => ({ ...releaseRate(l), Quantity: Number(e.target.value) }))} />
      <input aria-label="Rate" value={line.Rate} readOnly={rateLocked(line, canChangeRate)} onChange={(e) => setLine((l) => applyRateEdit(l, e.target.value))} />
      <output data-testid="amount">{line.Amount}</output>
      <output data-testid="remark">{line.Remark}</output>
      <output data-testid="edited">{String(Boolean(line.rateEdited))}</output>
      <output data-testid="sent">{JSON.stringify(choicePayload(line, true) || null)}</output>
      <LinePriceChoices
        itemUuid="art"
        info={{ mode: 'pack', sizeUnit: 'in' }}
        qty={line.Quantity}
        choice={line.priceChoice}
        onChoice={(c) => setLine((l) => applyChoice(l, c))}
        onQuote={(q, extra) => {
          if (typeof extra?.canChangeRate === 'boolean' && (q || extra.message)) setCanChangeRate(extra.canChangeRate);
          setLine((l) => applyQuote(l, q, extra));
        }}
      />
    </div>
  );
}

const choose = async (label, value) => {
  await waitFor(() => expect(screen.getByLabelText(label)).not.toBeDisabled());
  await waitFor(() => expect(screen.getByRole('option', { name: value })).toBeTruthy());
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

describe('Bill line priced from the item options', () => {
  test('asks the options in order, fills the rate, and locks it for staff', async () => {
    render(<Line />);
    await choose('Size', '8 X 10');
    await choose('Print Side', 'Front Back');
    // GSM had one value left, so it was picked for us.
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('4950'));
    expect(screen.getByLabelText('Rate').value).toBe('3.3');
    expect(screen.getByLabelText('Rate').readOnly).toBe(true);
    expect(screen.getByText(/dispatch 3 days/).textContent).toContain('₹4,950');
    expect(screen.getByTestId('remark').textContent).toBe('8 X 10 in · Front Back · 250');
    expect(JSON.parse(screen.getByTestId('sent').textContent)).toEqual({ values: { [keys.Size]: '8 X 10', [keys['Print Side']]: 'Front Back', [keys.GSM]: '250' } });

    // A new quantity is re-priced at the pack's rate per piece.
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '2000' } });
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('6600'));

    // Changing an earlier option clears the later ones.
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '6 X 4' } });
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('1920'));
  });

  test('an admin can change the rate and the line says so', async () => {
    admin = true;
    render(<Line />);
    await choose('Size', '8 X 10');
    await choose('Print Side', 'Single Side');
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('3300'));
    expect(screen.getByLabelText('Rate').readOnly).toBe(false);
    fireEvent.change(screen.getByLabelText('Rate'), { target: { value: '2' } });
    expect(screen.getByTestId('amount').textContent).toBe('3000');
    expect(screen.getByTestId('edited').textContent).toBe('true');
    // A new quantity keeps the admin's rate.
    fireEvent.change(screen.getByLabelText('Qty'), { target: { value: '1000' } });
    await waitFor(() => expect(screen.getByTestId('amount').textContent).toBe('3000'));
    expect(screen.getByTestId('edited').textContent).toBe('true');
  });
});

describe('linePricing helpers', () => {
  const q = { rate: 3.3, amount: 4950, summary: '8 X 10 in', days: 3 };

  test('a saved line keeps its rate until changed, and is marked if the list now differs', () => {
    const seeded = { Item: 'Art Card', Quantity: 1500, Rate: 3, Amount: 4500, Remark: 'urgent', ...seedPricing({ Remark: 'urgent', priceChoice: { values: { size: '8 X 10' }, rateChanged: false } }) };
    const after = applyQuote(seeded, q);
    expect(after).toMatchObject({ Rate: 3, Amount: 4500, rateEdited: true, keepRate: false, Remark: 'urgent' });
    expect(restorePriceListRate(after)).toMatchObject({ Rate: 3.3, Amount: 4950, rateEdited: false });
    // Once the quantity changes, the price list is used again.
    expect(applyQuote(releaseRate({ ...seeded, rateEdited: false }), q)).toMatchObject({ Rate: 3.3, Amount: 4950 });
  });

  test('changing the item clears its options and the remark the list wrote', () => {
    const line = applyQuote({ Item: 'Art Card', Quantity: 1500, Remark: '', priceChoice: { values: { size: '8 X 10' } } }, q);
    const cleared = clearPricing(line);
    expect(cleared).toMatchObject({ quoted: null, rateEdited: false, Remark: '' });
    expect(cleared.priceChoice).toBeUndefined();
    expect(choicePayload(line, null)).toBeUndefined();
    expect(applyQuote(line, null, { noRow: true })).toMatchObject({ quoted: null, noPrice: true });
  });
});
