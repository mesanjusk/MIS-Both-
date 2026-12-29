import { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../apiClient.js';
import { COST_TYPES, PRESETS, priceMissing, PRICE_TYPES, SCOPES, emptyChoice, emptyOption, fromView, optionProblems, priceText, scopeText, toPayload } from './optionModel';

// Add-ons of one item or card number: printing sides, lamination, doori, frame…
// priced on top of the item. One add-on can serve every product, whole item
// groups, a series of cards or chosen products, so it is entered once.
// Saved in item_options; items unchanged.

const input = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-200';
const small = 'rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm';
const label = 'block text-sm font-medium text-gray-700';
const card = 'rounded-2xl border border-gray-200 bg-white p-5 shadow-sm';
const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const danger = 'text-sm font-semibold text-red-700 hover:underline';
const message = (e, fallback) => e?.response?.data?.message || fallback;

function Picker({ items, value, onChange, placeholder }) {
  const [q, setQ] = useState('');
  const chosen = new Set(value);
  const term = q.trim().toLowerCase();
  const shown = items.filter((i) => !chosen.has(i.id) && (!term || i.label.toLowerCase().includes(term) || (i.hint || '').toLowerCase().includes(term))).slice(0, 30);
  const byId = new Map(items.map((i) => [i.id, i]));
  return (
    <div className="mt-1">
      <div className="mb-2 flex flex-wrap gap-1">
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-1 text-xs font-semibold text-violet-800">
            {byId.get(id)?.label || id}
            <button type="button" aria-label={'Remove ' + (byId.get(id)?.label || id)} onClick={() => onChange(value.filter((v) => v !== id))}>×</button>
          </span>
        ))}
      </div>
      <input type="search" className={input} placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
      {term && (
        <ul className="mt-1 max-h-56 overflow-auto rounded-lg border border-gray-200 bg-white text-sm">
          {shown.map((i) => (
            <li key={i.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-violet-50" onClick={() => { onChange([...value, i.id]); setQ(''); }}>
              {i.label}{i.hint && <span className="ml-2 text-xs text-gray-500">{i.hint}</span>}
            </button></li>
          ))}
          {!shown.length && <li className="px-3 py-2 text-gray-500">No match</li>}
        </ul>
      )}
    </div>
  );
}
Picker.propTypes = { items: PropTypes.array.isRequired, value: PropTypes.array.isRequired, onChange: PropTypes.func.isRequired, placeholder: PropTypes.string };

function OptionEditor({ start, scopes, onSaved, onCancel }) {
  const [o, setO] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [show, setShow] = useState(false);
  const problems = optionProblems(o);
  const set = (patch) => setO((prev) => ({ ...prev, ...patch }));
  const setChoice = (i, patch) => setO((prev) => ({ ...prev, choices: prev.choices.map((c, j) => (j === i ? { ...c, ...patch } : (patch.isDefault && prev.selection === 'one' ? { ...c, isDefault: false } : c))) }));
  const setProd = (i, patch) => setO((prev) => ({ ...prev, choices: prev.choices.map((c, j) => (j === i ? { ...c, production: { ...c.production, ...patch } } : c)) }));
  const products = useMemo(() => scopes.products.map((p) => ({ id: p.itemUuid, label: p.title, hint: p.group })), [scopes]);
  const groups = useMemo(() => scopes.groups.map((g) => ({ id: g, label: g })), [scopes]);

  async function save() {
    setShow(true);
    if (problems.length) return;
    setBusy(true); setError('');
    try {
      const payload = toPayload(o);
      const { data } = o.optionUuid
        ? await api.put('/api/item-options/' + encodeURIComponent(o.optionUuid), { ...payload, expectedRevision: o.revision })
        : await api.post('/api/item-options', payload);
      onSaved(data.result);
    } catch (e) { setError(message(e, 'The option could not be saved.')); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className={card}>
        <h3 className="mb-3 text-lg font-bold text-gray-900">{o.optionUuid ? 'Edit option' : 'New option'}</h3>
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
        {show && problems.length > 0 && <ul className="mb-3 list-disc rounded-lg bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <div className="grid gap-4 md:grid-cols-2">
          <label className={label}>Option name (what the customer sees)
            <input className={input} value={o.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Printing sides" />
          </label>
          <label className={label}>Help text (optional)
            <input className={input} value={o.help} maxLength={200} onChange={(e) => set({ help: e.target.value })} placeholder="e.g. Frame is fitted at our shop" />
          </label>
          <label className={label}>Customer can pick
            <select className={input} value={o.selection} onChange={(e) => set({ selection: e.target.value })}>
              <option value="one">One choice (e.g. Single side or Both sides)</option>
              <option value="many">Any number (tick boxes)</option>
            </select>
          </label>
          <label className={label}>Status
            <select className={input} value={o.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="active">In use (shown on products)</option>
              <option value="hidden">Switched off (kept, not shown)</option>
            </select>
          </label>
          {o.selection === 'one' && (
            <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={o.required} onChange={(e) => set({ required: e.target.checked })} />Customer must choose one</label>
          )}
        </div>
      </div>

      <div className={card}>
        <h3 className="mb-1 text-lg font-bold text-gray-900">Choices and prices</h3>
        <p className="mb-3 text-sm text-gray-500">Prices are added on top of the product price. Sq ft and running ft prices only show on products sold by size (flex, acrylic, wallpaper…), using the size the customer enters.</p>
        <div className="space-y-2">
          {o.choices.map((c, i) => (
            <div key={c.choiceUuid || i} className={'flex flex-wrap items-center gap-2 rounded-lg border p-2 ' + (c.active ? 'border-gray-200' : 'border-dashed border-gray-300 opacity-60')}>
              <input aria-label="Choice name" className={small + ' min-w-[160px] flex-1'} value={c.label} maxLength={60} placeholder="e.g. Both sides" onChange={(e) => setChoice(i, { label: e.target.value })} />
              <select aria-label="How it is charged" className={small} value={c.priceType} onChange={(e) => setChoice(i, { priceType: e.target.value })}>
                {PRICE_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
              {c.priceType !== 'none' && <input aria-label="Price" className={small + ' w-24'} inputMode="decimal" value={c.amount} placeholder={c.priceType === 'percent' ? '%' : '₹'} onChange={(e) => setChoice(i, { amount: e.target.value })} />}
              <label className="text-sm"><input type="checkbox" className="mr-1" checked={c.isDefault} onChange={(e) => setChoice(i, { isDefault: e.target.checked })} />Default</label>
              <label className="text-sm"><input type="checkbox" className="mr-1" checked={c.active} onChange={(e) => setChoice(i, { active: e.target.checked, isDefault: e.target.checked ? c.isDefault : false })} />In use</label>
              <button type="button" className={danger} onClick={() => set({ choices: o.choices.filter((_, j) => j !== i) })}>Remove</button>
              <details className="w-full border-t border-dashed pt-2 text-sm" open={c.production.executionMode !== 'none'}>
                <summary className="cursor-pointer text-xs font-semibold text-gray-500">Staff only (optional): who does it and our cost{c.production.executionMode === 'in_house' ? ' · in house' : c.production.executionMode === 'vendor' ? ' · vendor' : ''}</summary>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                <select aria-label="Who does this work" className={small} value={c.production.executionMode} onChange={(e) => setProd(i, { executionMode: e.target.value })}>
                  <option value="none">No work to track</option><option value="in_house">Done in house</option><option value="vendor">Done by a vendor</option>
                </select>
                {c.production.executionMode !== 'none' && (
                  <select aria-label="MIS service item" className={small + ' max-w-[200px]'} value={c.production.serviceItemUuid} onChange={(e) => setProd(i, { serviceItemUuid: e.target.value })}>
                    <option value="">Service item (optional)</option>
                    {(scopes.services || []).map((sv) => <option key={sv.itemUuid} value={sv.itemUuid}>{sv.title}</option>)}
                  </select>
                )}
                {c.production.executionMode === 'vendor' && (
                  <select aria-label="Usual vendor" className={small + ' max-w-[200px]'} value={c.production.vendorUuid} onChange={(e) => setProd(i, { vendorUuid: e.target.value })}>
                    <option value="">Usual vendor (optional)</option>
                    {(scopes.vendors || []).map((v) => <option key={v.vendorUuid} value={v.vendorUuid}>{v.name}</option>)}
                  </select>
                )}
                {c.production.executionMode !== 'none' && (
                  <>
                    <select aria-label="Our cost" className={small} value={c.production.costType} onChange={(e) => setProd(i, { costType: e.target.value })}>
                      {COST_TYPES.map(([v, t]) => <option key={v} value={v}>{v === 'none' ? t : 'Our cost ' + t}</option>)}
                    </select>
                    {c.production.costType !== 'none' && <input aria-label="Our cost amount" className={small + ' w-24'} inputMode="decimal" placeholder="₹" value={c.production.costAmount} onChange={(e) => setProd(i, { costAmount: e.target.value })} />}
                  </>
                )}
                </div>
              </details>
            </div>
          ))}
        </div>
        <button type="button" className={btn + ' mt-3'} disabled={o.choices.length >= 20} onClick={() => set({ choices: [...o.choices, emptyChoice()] })}>+ Add choice</button>
        <p className="mt-2 text-xs text-gray-500">A removed choice that was saved before is kept switched off, so older orders still show it. &quot;Staff only&quot; details (in house or vendor, usual vendor, our cost) never reach the website; they are used to plan the work and vendor accounts when the order comes into MIS.</p>
      </div>

      <div className={card}>
        <h3 className="mb-3 text-lg font-bold text-gray-900">Which products get this option</h3>
        <div className="space-y-2">
          {SCOPES.map(([v, t]) => (
            <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="scope" checked={o.scope === v} onChange={() => set({ scope: v })} />{t}</label>
          ))}
        </div>
        {o.scope === 'group' && <div className="mt-3"><span className={label}>Item groups</span><Picker items={groups} value={o.groupNames} onChange={(v) => set({ groupNames: v })} placeholder="Type a group name, e.g. Flex" /></div>}
        {o.scope === 'item' && <div className="mt-3"><span className={label}>Products</span><Picker items={products} value={o.itemUuids} onChange={(v) => set({ itemUuids: v })} placeholder="Type a product name" /></div>}
        {o.scope !== 'item' && <div className="mt-3"><span className={label}>Except these products (optional)</span><Picker items={products} value={o.excludeItemUuids} onChange={(v) => set({ excludeItemUuids: v })} placeholder="Type a product name" /></div>}
        <p className="mt-3 text-xs text-gray-500">Wedding cards: choose a whole series (All SK (M) cards) or one card number. A card&apos;s own printing, packing and name label prices stay in Rate Calculator; add only what is not there, like lamination, acrylic or doori.</p>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className={btn} onClick={onCancel}>Cancel</button>
        <button type="button" disabled={busy} onClick={save} className="rounded-xl bg-violet-700 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40">{busy ? 'Saving…' : 'Save option'}</button>
      </div>
    </div>
  );
}
OptionEditor.propTypes = { start: PropTypes.object.isRequired, scopes: PropTypes.object.isRequired, onSaved: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired };

const aimAt = (itemUuid, card) => (card ? `wedding:${card}` : itemUuid);

function AddOnCard({ row, productName, onOpen }) {
  return (
    <button type="button" onClick={onOpen} className={'rounded-2xl border bg-white p-4 text-left shadow-sm hover:border-violet-300 ' + (row.status === 'hidden' ? 'border-dashed opacity-60' : 'border-gray-200')}>
      <span className="flex items-center justify-between gap-2">
        <span className="font-semibold text-gray-900">{row.name}</span>
        {row.status !== 'hidden' && priceMissing(row) && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Price missing: not on the website</span>}
        {row.status === 'hidden' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Switched off</span>}
      </span>
      <span className="mt-1 block text-xs text-gray-500">{scopeText(row, productName)} · {row.selection === 'many' ? 'tick any' : 'pick one'}</span>
      <span className="mt-2 flex flex-wrap gap-1">
        {row.choices.filter((c) => c.active).map((c) => <span key={c.choiceUuid} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{c.label} · {priceText(c)}</span>)}
      </span>
    </button>
  );
}
AddOnCard.propTypes = { row: PropTypes.object.isRequired, productName: PropTypes.func.isRequired, onOpen: PropTypes.func.isRequired };

export default function AddOnsPanel({ itemUuid, card = '', itemName = 'this item' }) {
  const [rows, setRows] = useState([]);
  const [scopes, setScopes] = useState({ groups: [], products: [], services: [], vendors: [] });
  const [state, setState] = useState('loading');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const [a, b] = await Promise.all([api.get('/api/item-options', { params: { itemUuid, ...(card ? { card } : {}) }, cache: false }), api.get('/api/item-options/scopes')]);
      setRows(a.data.result || []); setScopes(b.data.result); setState('ready');
    } catch (e) { setError(message(e, 'Add-ons could not be loaded.')); setState('error'); }
  }, [itemUuid, card]);
  useEffect(() => { load(); }, [load]);

  const productName = useMemo(() => { const m = new Map(scopes.products.map((p) => [p.itemUuid, p.title])); return (id) => m.get(id) || 'Unknown product'; }, [scopes]);

  if (editing) {
    return <OptionEditor key={editing.optionUuid || 'new'} start={editing} scopes={scopes} onCancel={() => setEditing(null)}
      onSaved={(saved) => { setEditing(null); setNotice(`Saved "${saved.name}".`); load(); }} />;
  }

  // A new add-on starts on this item only; "Every product" is one tap away.
  const start = (preset) => setEditing({ ...emptyOption(preset), itemUuids: [aimAt(itemUuid, card)] });
  const here = rows.filter((r) => r.applies), others = rows.filter((r) => !r.applies);
  const list = (some) => <div className="grid gap-3 md:grid-cols-2">{some.map((r) => <AddOnCard key={r.optionUuid} row={r} productName={productName} onOpen={() => setEditing(fromView(r))} />)}</div>;
  return (
    <div>
      <p className="mb-3 text-sm text-gray-500">Extras a customer can add to {itemName}, with their price. They show on sanjusk.in and on the bill. An add-on can also serve every product, a group or a card series: open it and change where it applies.</p>
      {notice && <p role="status" className="mb-3 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {error && <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button type="button" className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800" onClick={() => start()}>+ New add-on</button>
        <span className="text-sm text-gray-500">or start from:</span>
        {PRESETS.map((p) => <button key={p.name} type="button" className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs font-semibold text-violet-800 hover:bg-violet-100" onClick={() => start(p)}>{p.name}</button>)}
      </div>
      {list(here)}
      {state === 'loading' && <p role="status" className="p-6 text-center text-gray-500">Loading add-ons…</p>}
      {state === 'ready' && !here.length && <p className="p-6 text-center text-gray-500">No add-ons here yet. Start from one of the examples above.</p>}
      {state === 'error' && <p className="p-6 text-center"><button type="button" className={btn} onClick={load}>Try again</button></p>}
      {state === 'ready' && others.length > 0 && <details className="mt-5"><summary className="mb-3 cursor-pointer text-sm font-semibold text-gray-700">Add-ons of other products ({others.length})</summary>{list(others)}</details>}
    </div>
  );
}
AddOnsPanel.propTypes = { itemUuid: PropTypes.string.isRequired, card: PropTypes.string, itemName: PropTypes.string };
