// Asks what a bill or order line needs, and reports the rate it gives:
//   - an item's options (size, GSM, paper…), in the order set in "Options & prices"
//   - the design, for an item or wedding card number that has designs
//   - a wedding card's own services (printing, packing, name label)
//   - add-ons (front and back, lamination, acrylic, doori…)
// The order routes check the rate again on save (services/linePriceCheck.js).

import { useEffect, useRef, useState } from 'react';
import { loadLineSetup, tryChoices, tryQuote } from './itemPricesApi';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const sizeWord = (unit) => (unit === 'in' ? 'inches' : 'feet');
const EMPTY = { designs: [], options: [], services: [], unpriced: [], asksSize: false };
const extra = (c) => {
  const a = Number(c.amount) || 0;
  return { per_piece: ` (+${money(a)} each)`, per_sqft: ` (+${money(a)}/sq ft)`, per_running_ft: ` (+${money(a)}/running ft)`, flat: ` (+${money(a)})`, percent: ` (+${a}%)` }[c.priceType] || '';
};
const field = 'flex flex-col text-xs text-gray-600';
const box = 'min-w-[7rem] rounded border bg-white p-1 text-sm text-gray-900 disabled:opacity-50';

/**
 * @param {object} props
 * @param {string} props.itemUuid
 * @param {{mode?:string,sizeUnit?:string,card?:string,designs?:number,addons?:number}} props.info   from useBillingItems
 * @param {number} props.qty
 * @param {number} [props.rate]   the rate on the line now; add-ons go on top of it when the item has no price list
 * @param {object} props.choice   { values, width, height, designUuid, services, addons, baseRate }
 * @param {(choice:object) => void} props.onChoice       picked options changed
 * @param {(quote:object|null, extra:{noRow?:boolean,message?:string,summary?:string,canChangeRate?:boolean}) => void} props.onQuote
 */
export default function LinePriceChoices({ itemUuid, info, qty, rate, choice, onChoice, onQuote }) {
  const [state, setState] = useState({ options: [], quantities: [], complete: false });
  const [setup, setSetup] = useState(EMPTY);
  const [message, setMessage] = useState('');
  const table = Boolean(info?.mode), card = info?.card || '';
  const more = Boolean(card || info?.designs || info?.addons);
  const values = choice?.values || {};
  const valuesKey = JSON.stringify(values);
  const picksKey = JSON.stringify([choice?.designUuid, choice?.services, choice?.addons, choice?.baseRate]);
  const sqft = info?.mode === 'sqft';
  const onQuoteRef = useRef(onQuote);
  onQuoteRef.current = onQuote;
  const onChoiceRef = useRef(onChoice);
  onChoiceRef.current = onChoice;

  // Designs, add-ons and services of this item or card.
  useEffect(() => {
    if (!more) { setSetup(EMPTY); return undefined; }
    let alive = true;
    loadLineSetup({ itemUuid, ...(card ? { card } : {}) })
      .then((res) => alive && setSetup({ ...EMPTY, ...res }))
      .catch(() => alive && setMessage('Designs and add-ons could not be loaded.'));
    return () => { alive = false; };
  }, [itemUuid, card, more]);

  // Options still possible for what has been picked so far.
  useEffect(() => {
    if (!table) return undefined;
    let alive = true;
    tryChoices({ itemUuid, values })
      .then((res) => {
        if (!alive) return;
        setState(res);
        // One-value lists are picked by the server; keep the line in step.
        const resolved = {};
        for (const o of res.options) if (o.value) resolved[o.key] = o.value;
        if (JSON.stringify(resolved) !== valuesKey) onChoiceRef.current({ ...choice, values: resolved });
      })
      .catch(() => alive && setMessage('Options could not be loaded.'));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemUuid, valuesKey, table]);

  // Price for the picks and quantity. An item without a price list is only
  // priced once a design or add-on is picked; until then its rate is typed.
  const w = Number(choice?.width) || 0;
  const h = Number(choice?.height) || 0;
  const picked = Boolean(choice?.designUuid || choice?.baseRate || Object.keys(choice?.addons || {}).length);
  const ready = Number(qty) > 0 && (table ? state.complete && (!sqft || (w > 0 && h > 0)) : Boolean(card) || picked);
  useEffect(() => {
    if (!ready) {
      setMessage('');
      onQuoteRef.current(null, {});
      return undefined;
    }
    let alive = true;
    tryQuote({
      itemUuid, values, qty: Number(qty), width: w || undefined, height: h || undefined,
      ...(more ? { full: true, card: card || undefined, designUuid: choice?.designUuid, services: choice?.services, addons: choice?.addons, baseRate: choice?.baseRate } : {}),
    })
      .then((q) => {
        if (!alive) return;
        setMessage(q.amount == null ? '' : `${money(q.amount)} · ${money(q.rate)} each${q.addonsTotal ? `, add-ons ${money(q.addonsTotal)}` : ''}${q.days != null ? ` · dispatch ${q.days} days` : ''}`);
        onQuoteRef.current(q, { canChangeRate: Boolean(q.canChangeRate) });
      })
      .catch((e) => {
        if (!alive) return;
        const d = e?.response?.data || {};
        setMessage(d.message || 'The price could not be worked out.');
        onQuoteRef.current(null, { noRow: Boolean(d.noRow), message: d.message, summary: d.summary, canChangeRate: Boolean(d.canChangeRate) });
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemUuid, card, more, valuesKey, picksKey, ready, qty, w, h]);

  const pick = (key, value) => {
    // Changing an option clears the ones asked after it.
    const next = {};
    for (const o of state.options) {
      if (o.key === key) { if (value) next[key] = value; break; }
      if (values[o.key]) next[o.key] = values[o.key];
    }
    onChoice({ ...choice, values: next });
  };

  const design = setup.designs.find((d) => d.designUuid === choice?.designUuid);
  const options = setup.options.filter((o) => !(design?.optionsOff || []).includes(o.optionUuid));
  const pickDesign = (designUuid) => {
    const off = setup.designs.find((d) => d.designUuid === designUuid)?.optionsOff || [];
    const addons = Object.fromEntries(Object.entries(choice?.addons || {}).filter(([id]) => !off.includes(id)));
    onChoice({ ...choice, values, designUuid: designUuid || undefined, addons: Object.keys(addons).length ? addons : undefined });
  };
  const chosenOf = (o) => choice?.addons?.[o.optionUuid] || o.choices.filter((c) => c.isDefault).map((c) => c.choiceUuid);
  const pickAddon = (o, ids) => {
    const addons = { ...(choice?.addons || {}) };
    if (ids.length) addons[o.optionUuid] = ids; else delete addons[o.optionUuid];
    onChoice({ ...choice, values, addons, ...(!table && !card && !choice?.baseRate && Number(rate) > 0 ? { baseRate: Number(rate) } : {}) });
  };
  const services = choice?.services || setup.services.filter((s) => s.isDefault).map((s) => s.key);
  const size = (unit) => ['width', 'height'].map((side) => {
    const name = side === 'width' ? 'Width' : 'Height';
    return (
      <label key={side} className={field}>
        {`${name} (${sizeWord(unit)})`}
        <input aria-label={name} type="number" min="0" className="w-24 rounded border p-1 text-sm"
          value={choice?.[side] || ''} onChange={(e) => onChoice({ ...choice, values, [side]: Number(e.target.value) || 0 })} />
      </label>
    );
  });

  if (!table && !card && !setup.designs.length && !setup.options.length) return null;
  return (
    <div className="rounded border border-blue-100 bg-blue-50/60 p-2" data-testid="line-price-choices">
      <div className="flex flex-wrap items-end gap-2">
        {design?.thumbnail && <img src={design.thumbnail.replace('/image/upload/', '/image/upload/c_fill,w_96,h_96,f_auto,q_auto/')} alt="" className="h-12 w-12 rounded object-cover" />}
        {setup.designs.length > 0 && (
          <label className={field}>
            Design
            <select aria-label="Design" className={box} value={choice?.designUuid || ''} onChange={(e) => pickDesign(e.target.value)}>
              <option value="">Not chosen</option>
              {setup.designs.map((d) => <option key={d.designUuid} value={d.designUuid}>{d.code && d.code !== d.name ? `${d.name} (${d.code})` : d.name}</option>)}
            </select>
          </label>
        )}
        {table && state.options.map((o, i) => (
          <label key={o.key} className={field}>
            {`${i + 1}. ${o.name}${o.unit ? ` (${o.unit})` : ''}`}
            <select
              aria-label={o.name}
              className={box}
              value={o.value || ''}
              disabled={!o.values.length}
              onChange={(e) => pick(o.key, e.target.value)}
            >
              <option value="">Choose…</option>
              {o.values.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        ))}
        {sqft && size(info.sizeUnit)}
        {setup.asksSize && size('ft')}
        {!table && !card && options.length > 0 && (
          <label className={field}>
            Rate without add-ons
            <input aria-label="Rate without add-ons" type="number" min="0" step="any" className="w-28 rounded border p-1 text-sm" value={choice?.baseRate || ''} placeholder={Number(rate) > 0 ? String(rate) : '₹'}
              onChange={(e) => onChoice({ ...choice, values, baseRate: Number(e.target.value) || undefined })} />
          </label>
        )}
        {options.filter((o) => o.selection !== 'many').map((o) => (
          <label key={o.optionUuid} className={field}>
            {o.name}
            <select aria-label={o.name} className={box} value={chosenOf(o)[0] || ''} onChange={(e) => pickAddon(o, e.target.value ? [e.target.value] : [])}>
              {!o.choices.some((c) => c.isDefault) && <option value="">{o.required ? 'Choose…' : 'No'}</option>}
              {o.choices.map((c) => <option key={c.choiceUuid} value={c.choiceUuid}>{c.label + extra(c)}</option>)}
            </select>
          </label>
        ))}
      </div>
      {setup.services.length > 0 && (
        <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-800">
          <legend className="sr-only">Included with the card</legend>
          {setup.services.map((s) => (
            <label key={s.key} className="flex items-center gap-1">
              <input type="checkbox" checked={services.includes(s.key)}
                onChange={(e) => onChoice({ ...choice, values, services: setup.services.map((x) => x.key).filter((k) => (k === s.key ? e.target.checked : services.includes(k))) })} />
              {s.label} <span className="text-xs text-gray-500">{s.rate > 0 ? `${money(s.rate)} ${s.unit}` : 'no charge'}</span>
            </label>
          ))}
        </fieldset>
      )}
      {options.filter((o) => o.selection === 'many').map((o) => (
        <fieldset key={o.optionUuid} className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-800">
          <legend className="text-xs text-gray-600">{o.name}</legend>
          {o.choices.map((c) => {
            const chosen = chosenOf(o);
            return (
              <label key={c.choiceUuid} className="flex items-center gap-1">
                <input type="checkbox" checked={chosen.includes(c.choiceUuid)}
                  onChange={(e) => pickAddon(o, e.target.checked ? [...chosen, c.choiceUuid] : chosen.filter((x) => x !== c.choiceUuid))} />
                {c.label + extra(c)}
              </label>
            );
          })}
        </fieldset>
      ))}
      {table && state.quantities?.length > 0 && (
        <p className="mt-1 text-xs text-gray-500">{`Packs: ${state.quantities.join(', ')}`}</p>
      )}
      {setup.unpriced.length > 0 && <p className="mt-1 text-xs text-gray-500">{`No price yet: ${setup.unpriced.join(', ')}. Add it in Website Designs, Add-on options.`}</p>}
      {message && <p className="mt-1 text-sm font-medium text-blue-800" role="status">{message}</p>}
    </div>
  );
}
