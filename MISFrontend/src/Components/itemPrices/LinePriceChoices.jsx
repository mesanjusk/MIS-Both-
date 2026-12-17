/* eslint-disable react/prop-types */
// Asks an item's options (size, GSM, paper…) on a bill or order line, in the
// order set in the item's "Options & prices", and reports the price-list rate.
// The order routes check the rate again on save (services/linePriceCheck.js).

import { useEffect, useRef, useState } from 'react';
import { tryChoices, tryQuote } from './itemPricesApi';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const sizeWord = (unit) => (unit === 'in' ? 'inches' : 'feet');

/**
 * @param {object} props
 * @param {string} props.itemUuid
 * @param {{mode:string,sizeUnit:string}} props.info   from usePricedItems
 * @param {number} props.qty
 * @param {{values?:object,width?:number,height?:number}} props.choice
 * @param {(choice:object) => void} props.onChoice       picked options changed
 * @param {(quote:object|null, extra:{noRow?:boolean,message?:string,canChangeRate?:boolean}) => void} props.onQuote
 */
export default function LinePriceChoices({ itemUuid, info, qty, choice, onChoice, onQuote }) {
  const [state, setState] = useState({ options: [], quantities: [], complete: false });
  const [message, setMessage] = useState('');
  const values = choice?.values || {};
  const valuesKey = JSON.stringify(values);
  const sqft = info?.mode === 'sqft';
  const onQuoteRef = useRef(onQuote);
  onQuoteRef.current = onQuote;
  const onChoiceRef = useRef(onChoice);
  onChoiceRef.current = onChoice;

  // Options still possible for what has been picked so far.
  useEffect(() => {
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
  }, [itemUuid, valuesKey]);

  // Price for the picked options and quantity.
  const w = Number(choice?.width) || 0;
  const h = Number(choice?.height) || 0;
  useEffect(() => {
    if (!state.complete || !(Number(qty) > 0) || (sqft && !(w > 0 && h > 0))) {
      setMessage('');
      onQuoteRef.current(null, {});
      return undefined;
    }
    let alive = true;
    tryQuote({ itemUuid, values, qty: Number(qty), width: w || undefined, height: h || undefined })
      .then((q) => {
        if (!alive) return;
        setMessage(`${money(q.amount)} · ${money(q.rate)} each${q.days != null ? ` · dispatch ${q.days} days` : ''}`);
        onQuoteRef.current(q, { canChangeRate: Boolean(q.canChangeRate) });
      })
      .catch((e) => {
        if (!alive) return;
        const d = e?.response?.data || {};
        setMessage(d.message || 'The price could not be worked out.');
        onQuoteRef.current(null, { noRow: Boolean(d.noRow), message: d.message, canChangeRate: Boolean(d.canChangeRate) });
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemUuid, valuesKey, state.complete, qty, w, h, sqft]);

  const pick = (key, value) => {
    // Changing an option clears the ones asked after it.
    const next = {};
    for (const o of state.options) {
      if (o.key === key) { if (value) next[key] = value; break; }
      if (values[o.key]) next[o.key] = values[o.key];
    }
    onChoice({ ...choice, values: next });
  };

  return (
    <div className="rounded border border-blue-100 bg-blue-50/60 p-2" data-testid="line-price-choices">
      <div className="flex flex-wrap gap-2">
        {state.options.map((o, i) => (
          <label key={o.key} className="flex flex-col text-xs text-gray-600">
            {`${i + 1}. ${o.name}${o.unit ? ` (${o.unit})` : ''}`}
            <select
              aria-label={o.name}
              className="min-w-[7rem] rounded border bg-white p-1 text-sm text-gray-900 disabled:opacity-50"
              value={o.value || ''}
              disabled={!o.values.length}
              onChange={(e) => pick(o.key, e.target.value)}
            >
              <option value="">Choose…</option>
              {o.values.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        ))}
        {sqft && (
          <>
            <label className="flex flex-col text-xs text-gray-600">
              {`Width (${sizeWord(info.sizeUnit)})`}
              <input aria-label="Width" type="number" min="0" className="w-24 rounded border p-1 text-sm"
                value={choice?.width || ''} onChange={(e) => onChoice({ ...choice, width: Number(e.target.value) || 0 })} />
            </label>
            <label className="flex flex-col text-xs text-gray-600">
              {`Height (${sizeWord(info.sizeUnit)})`}
              <input aria-label="Height" type="number" min="0" className="w-24 rounded border p-1 text-sm"
                value={choice?.height || ''} onChange={(e) => onChoice({ ...choice, height: Number(e.target.value) || 0 })} />
            </label>
          </>
        )}
      </div>
      {state.quantities?.length > 0 && (
        <p className="mt-1 text-xs text-gray-500">{`Packs: ${state.quantities.join(', ')}`}</p>
      )}
      {message && <p className="mt-1 text-sm font-medium text-blue-800" role="status">{message}</p>}
    </div>
  );
}
