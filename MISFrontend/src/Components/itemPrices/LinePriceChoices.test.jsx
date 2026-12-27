import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../../apiClient.js';
import LinePriceChoices from './LinePriceChoices';
import {
  applyChoice, applyQuote, applyRateEdit, billingInfo, cardItems, choicePayload, clearPricing, rateLocked, releaseRate,
  restorePriceListRate, searchItems, seedPricing,
} from './linePricing';
// The real MIS rules, so the bill line is tested against what the server does.
import { normalizeTable, choicesFor, quote } from '../../../../MISBackend/src/utils/itemPriceTable.js';
import { cardServices, lineOptions, quoteLine } from '../../../../MISBackend/src/utils/lineQuote.js';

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

describe('designs, add-ons and wedding card numbers on a bill line', () => {
  const option = (id, choices, more = {}) => ({ optionUuid: id, name: id, scope: 'all', selection: 'one', status: 'active', ...more,
    choices: choices.map(([label, amount]) => ({ choiceUuid: `${id}-${label}`, label, priceType: amount ? 'per_piece' : 'none', amount: amount || 0, isDefault: !amount })) });
  const options = [option('Doori', [['Without'], ['With', 3]]), option('Lamination', [['Without'], ['Matte', 2]])];
  const card = { ref: 'BOX:001', brand: 'BOX', code: '001', variant: { originalPrice: 20, markupPercent: 10, printingCharge: 150, packingCharge: 50, designCharge: 300, nameLabelCharge: 2 } };
  const designs = [{ designUuid: 'g', name: 'Ganesh', code: '', thumbnail: '', optionsOff: [] }, { designUuid: 'p', name: 'Peacock', code: 'P1', thumbnail: '', optionsOff: ['Doori'] }];
  const infos = { box: { itemUuid: 'wed', card: 'BOX:001', name: 'Box Wedding Card 001', group: 'Wedding Card', designs: 2, addons: 2 }, vc: { itemUuid: 'vc', name: 'Visiting Card', designs: 0, addons: 2 } };
  beforeEach(() => {
    api.defaults.adapter = async (config) => {
      const body = JSON.parse(config.data), reply = (status, data) => {
        const res = { status, statusText: 'OK', headers: {}, config, data, request: {} };
        if (status >= 400) { const e = new Error('fail'); e.response = res; throw e; }
        return res;
      };
      const line = body.card ? { item: { Item_uuid: 'wed' }, card, options } : { item: { Item_uuid: 'vc' }, options };
      if (config.url === '/api/item-prices/setup') return reply(200, { result: { designs: body.card ? designs : [], options: lineOptions(line), services: body.card ? cardServices(card.variant) : [], unpriced: ['Acrylic'], asksSize: false } });
      const q = quoteLine({ ...line, design: designs.find((d) => d.designUuid === body.designUuid), qty: body.qty, choice: body });
      return q.error ? reply(400, { message: q.error, noRow: Boolean(q.noRow) }) : reply(200, { result: { ...q, free: q.base !== 'table', canChangeRate: false } });
    };
  });

  function PickLine({ info, start }) {
    const [line, setLine] = useState({ Item: info.name, Quantity: 200, Rate: 0, Amount: 0, Remark: '', ...start });
    return (
      <div>
        <input aria-label="Rate" value={line.Rate} readOnly={rateLocked(line, false)} onChange={(e) => setLine((l) => applyRateEdit(l, e.target.value))} />
        <output data-testid="amount">{line.Amount}</output>
        <output data-testid="remark">{line.Remark}</output>
        <output data-testid="sent">{JSON.stringify(choicePayload(line, info) || null)}</output>
        <LinePriceChoices itemUuid={info.itemUuid} info={info} qty={line.Quantity} rate={line.Rate} choice={line.priceChoice}
          onChoice={(c) => setLine((l) => applyChoice(l, c))} onQuote={(q, extra) => setLine((l) => applyQuote(l, q, extra))} />
      </div>
    );
  }
  const amount = (n) => waitFor(() => expect(screen.getByTestId('amount').textContent).toBe(String(n)));

  test('a card fills its price at once; design, services and add-ons change it and are written on the line', async () => {
    render(<PickLine info={infos.box} />);
    await amount(5100); // 22 x 200 + 300 + 150 x 2 + 50 x 2
    fireEvent.change(await screen.findByLabelText('Design'), { target: { value: 'g' } });
    fireEvent.change(await screen.findByLabelText('Doori'), { target: { value: 'Doori-With' } });
    fireEvent.click(screen.getByLabelText(/Name label/));
    await amount(6100);
    expect(screen.getByTestId('remark').textContent).toBe('Ganesh · Printing · Packing · Name label · Doori: With');
    expect(JSON.parse(screen.getByTestId('sent').textContent)).toEqual({ values: {}, card: 'BOX:001', designUuid: 'g', services: ['design', 'printing', 'packing', 'nameLabel'], addons: { Doori: ['Doori-With'] } });
    expect(screen.getByText(/No price yet: Acrylic/)).toBeTruthy();
    // Peacock has no doori, so it leaves the line and the price.
    fireEvent.change(screen.getByLabelText('Design'), { target: { value: 'p' } });
    await amount(5500);
    expect(screen.queryByLabelText('Doori')).toBeNull();
    // Staff may agree another rate for a card.
    expect(screen.getByLabelText('Rate').readOnly).toBe(false);
  });

  test('any other item: add-ons go on top of the typed rate, and nothing is sent until one is picked', async () => {
    render(<PickLine info={infos.vc} start={{ Rate: 5, Amount: 1000 }} />);
    const lamination = await screen.findByLabelText('Lamination');
    expect(screen.getByTestId('sent').textContent).toBe('null');
    expect(screen.getByTestId('amount').textContent).toBe('1000');
    fireEvent.change(lamination, { target: { value: 'Lamination-Matte' } });
    await amount(1400);
    expect(screen.getByLabelText('Rate').value).toBe('7');
    expect(screen.getByTestId('remark').textContent).toBe('Lamination: Matte');
    expect(JSON.parse(screen.getByTestId('sent').textContent)).toEqual({ values: {}, addons: { Lamination: ['Lamination-Matte'] }, baseRate: 5 });
    fireEvent.change(screen.getByLabelText('Rate without add-ons'), { target: { value: '6' } });
    await amount(1600);
    fireEvent.change(screen.getByLabelText('Lamination'), { target: { value: 'Lamination-Without' } });
    await amount(1200);
    expect(screen.getByTestId('remark').textContent).toBe('');
  });

  test('items are searched by any words of their name', () => {
    const list = ['Art Card', 'Box Wedding Card 001', 'Box Wedding Card 002', 'Wedding Card SK (M) 001'].map((Item_name) => ({ Item_name }));
    expect(searchItems(list, 'box 001').map((o) => o.Item_name)).toEqual(['Box Wedding Card 001']);
    expect(searchItems(list, '001')).toHaveLength(2);
    expect(searchItems(list, 'box wedding card 002')[0].Item_name).toBe('Box Wedding Card 002');
    expect(searchItems(list, 'box wedding card 002')).toHaveLength(4);
    expect(searchItems(list, '')).toHaveLength(4);
  });

  test('cards are found by name, or by number when the series was renamed, and join the item list', () => {
    const info = { items: new Map([['vc', infos.vc]]), cards: [infos.box] };
    expect(billingInfo(info, { name: 'Visiting Card', itemUuid: 'vc' })).toBe(infos.vc);
    expect(billingInfo(info, { name: 'box wedding card 001' })).toBe(infos.box);
    expect(billingInfo(info, { name: 'Old series 001', choice: { card: 'BOX:001' } })).toBe(infos.box);
    expect(billingInfo(info, { name: 'Pen', itemUuid: 'pen' })).toBeNull();
    expect(cardItems(info)[0]).toMatchObject({ Item_name: 'Box Wedding Card 001', Item_uuid: 'wed', Item_group: 'Wedding Card', card: 'BOX:001' });
    const saved = seedPricing({ Remark: '', priceChoice: { values: {}, card: 'BOX:001', designUuid: 'g', addons: { Doori: ['x'] }, quotedAmount: 5, summary: 's' } });
    expect(saved.priceChoice).toEqual({ values: {}, card: 'BOX:001', designUuid: 'g', addons: { Doori: ['x'] } });
  });
});
