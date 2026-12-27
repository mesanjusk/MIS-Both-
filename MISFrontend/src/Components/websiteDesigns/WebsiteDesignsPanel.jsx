import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../apiClient.js';
import useInfiniteScroll from '../../hooks/useInfiniteScroll';
import { move } from './designModel';

// "Website Designs" tab of the Workflow Design area: many designs under one
// MIS product or wedding card number. A design is not a new item: it keeps its
// own photos, editable templates and print files, and orders and bills still use
// the item. On sanjusk.in every published design is a product of its own.
// Navigation (product / card / design / options) is local state, not the URL.

const DesignEditor = lazy(() => import('./DesignEditor'));
const OptionsPanel = lazy(() => import('./OptionsPanel'));
const ManyDesigns = lazy(() => import('./ManyDesigns'));

const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const field = 'rounded-xl border border-gray-300 px-3 py-2 text-sm';
const thumb = url => (url && url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_fill,w_96,h_96,f_auto,q_auto/') : url);
const message = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;
const STATUS = { published: ['Published', 'bg-green-100 text-green-800'], draft: ['Draft', 'bg-gray-100 text-gray-700'], hidden: ['Hidden', 'bg-amber-100 text-amber-800'] };
const PAGE = 30; // rows shown at first; more appear as the list is scrolled

function Badge({ status }) {
  const [t, c] = STATUS[status] || STATUS.draft;
  return <span className={'rounded-full px-2 py-0.5 text-xs font-bold ' + c}>{t}</span>;
}
Badge.propTypes = { status: PropTypes.string };

export default function WebsiteDesignsPanel({ initialItem = '' }) {
  const [nav, setNav] = useState({ item: initialItem, card: '', design: '', tab: 'designs' });
  const itemUuid = nav.item;
  const card = nav.card; // a wedding card number, "M:501"
  const open = nav.design; // designUuid, 'new', 'many', or 'own': the card's own photos and status
  const tab = nav.tab;
  const [products, setProducts] = useState([]);
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [notice, setNotice] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(PAGE);

  const go = (next) => setNav({ item: next.item || '', card: next.card || '', design: next.design || '', tab: 'designs' });

  const loadProducts = useCallback(async () => {
    setState('loading');
    try {
      const { data: d } = await api.get('/api/item-designs/products');
      setProducts(d.result || []);
      setState('ready');
    } catch (e) { setNotice(message(e, 'Products could not be loaded.')); setState('error'); }
  }, []);

  const loadDesigns = useCallback(async () => {
    setState('loading');
    try {
      const { data: d } = await api.get('/api/item-designs', { params: { itemUuid, ...(card ? { card } : {}) } });
      setData(d.result);
      setState('ready');
    } catch (e) { setNotice(message(e, 'Designs could not be loaded.')); setState('error'); }
  }, [itemUuid, card]);

  useEffect(() => {
    setNotice(''); setQ(''); setLimit(PAGE);
    if (open || tab === 'options') return;
    if (itemUuid) loadDesigns(); else loadProducts();
  }, [itemUuid, card, open, tab, loadDesigns, loadProducts]);

  const shownProducts = useMemo(() => {
    const term = q.trim().toLowerCase();
    return products.filter(p => !term || [p.title, p.group].some(v => String(v || '').toLowerCase().includes(term)));
  }, [products, q]);

  const rows = useMemo(() => data?.designs || [], [data]);
  const listLength = itemUuid ? null : shownProducts.length;
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter(r => (filter === 'all' || (filter === 'needs' && (r.needsPhotos ?? !r.photos)) || (filter === 'templates' && !r.templates) || (filter === 'none' && !r.designs) || r.status === filter) &&
      (!term || [r.name, r.code, r.weddingCode].some(v => String(v || '').toLowerCase().includes(term))));
  }, [rows, q, filter]);
  const needs = rows.filter(r => r.needsPhotos ?? !r.photos).length;
  const total = listLength ?? shown.length;
  const sentinelRef = useInfiniteScroll({ hasMore: limit < total, loading: state === 'loading', onLoadMore: () => setLimit(l => l + PAGE) });
  const moreRow = limit < total && <p ref={sentinelRef} role="status" className="p-4 text-center text-sm text-gray-500">Loading more…</p>;

  // Position on the website: the first design is the one customers see first.
  async function moveDesign(row, by) {
    const next = move(rows, rows.indexOf(row), by);
    if (next === rows) return;
    setData((d) => ({ ...d, designs: next }));
    setNotice('');
    try { await api.put('/api/item-designs/order', { itemUuid, ...(card ? { card } : {}), order: next.map(r => r.designUuid) }); }
    catch (e) { await loadDesigns(); setNotice(message(e, 'The order could not be saved.')); }
  }

  if (open === 'many' && itemUuid && data) {
    return (
      <Suspense fallback={<p role="status" className="p-4 text-gray-600">Opening…</p>}>
        <ManyDesigns itemUuid={itemUuid} cardRef={card} cardPhotos={data.photos} itemTitle={data.item?.title || 'this product'} existing={rows} onDone={() => go({ item: itemUuid, card })} />
      </Suspense>
    );
  }

  if (open && itemUuid) {
    const [brand, code] = card.split(':');
    return (
      <div className="p-3">
        <Suspense fallback={<p role="status" className="p-4 text-gray-600">Opening the design…</p>}>
          <DesignEditor key={open} itemUuid={itemUuid} designUuid={open === 'own' || open === 'new' ? '' : open} cardRef={open === 'own' ? '' : card}
            wedding={open === 'own' ? { brand, code } : null}
            onSaved={(d) => setNav({ item: itemUuid, card, design: open === 'own' ? 'own' : d.designUuid, tab: 'designs' })}
            onDone={() => go({ item: itemUuid, card })} />
        </Suspense>
      </div>
    );
  }

  const tabs = (
    <div role="tablist" aria-label="Designs or options" className="mb-4 inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
      {[['designs', 'Designs'], ['options', 'Add-on options']].map(([k, t]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setNav({ item: '', card: '', design: '', tab: k })}
          className={'rounded-lg px-4 py-2 text-sm font-semibold ' + (tab === k ? 'bg-white text-violet-800 shadow-sm' : 'text-gray-600 hover:text-gray-900')}>{t}</button>
      ))}
    </div>
  );

  if (!itemUuid && tab === 'options') {
    return (
      <div className="p-3">
        <h2 className="text-lg font-bold text-gray-900">Website Designs</h2>
        {tabs}
        <Suspense fallback={<p role="status" className="p-4 text-gray-600">Loading options…</p>}><OptionsPanel /></Suspense>
      </div>
    );
  }

  if (!itemUuid) {
    return (
      <div className="p-3">
        <h2 className="text-lg font-bold text-gray-900">Website Designs</h2>
        {tabs}
        <p className="mb-4 text-sm text-gray-500">Pick a product or a wedding card, then add its designs. On sanjusk.in every published design is its own product, with its own photos (up to 20). Bills and orders still use the one item, so no new item is needed.</p>
        <input type="search" aria-label="Search products" placeholder="Search products" value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} className={field + ' mb-3 w-full'} />
        {notice && <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{notice}</div>}
        <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white shadow-sm">
          {shownProducts.slice(0, limit).map(p => (
            <li key={p.itemUuid}>
              <button type="button" onClick={() => go({ item: p.itemUuid })} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
                <span>
                  <span className="block font-semibold text-gray-900">{p.title}</span>
                  <span className="text-xs text-gray-500">{p.group || '—'}</span>
                </span>
                <span className="text-right text-sm text-gray-600">
                  {p.wedding ? `${p.cards} card${p.cards === 1 ? '' : 's'} · ` : ''}{p.designs} design{p.designs === 1 ? '' : 's'}
                  {p.wedding && p.needPhotos > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">{p.needPhotos} need photos</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {moreRow}
        {state === 'loading' && <p role="status" className="p-6 text-center text-gray-500">Loading products…</p>}
        {state === 'ready' && !shownProducts.length && <p className="p-6 text-center text-gray-500">No products match.</p>}
        {state === 'error' && <p className="p-6 text-center"><button type="button" className={btn} onClick={loadProducts}>Try again</button></p>}
      </div>
    );
  }

  const wedding = Boolean(data?.item?.wedding);
  return (
    <div className="p-3">
      <button type="button" className="mb-2 text-sm font-semibold text-violet-700 hover:underline" onClick={() => go(card ? { item: itemUuid } : {})}>{card ? '← All wedding cards' : '← All products'}</button>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{data?.item?.title || 'Designs'}</h2>
          <p className="text-sm text-gray-500">
            {rows.length} {wedding ? 'card' : 'design'}{rows.length === 1 ? '' : 's'}{needs ? ` · ${needs} need photos` : ''}
            {wedding && ' · Open a card to add its designs. Card numbers and prices are in Rate Calculator.'}
          </p>
        </div>
        {!wedding && data && <div className="flex flex-wrap gap-2">
          {card && <button type="button" onClick={() => go({ item: itemUuid, card, design: 'own' })} className={btn}>Card photos and show/hide</button>}
          <button type="button" onClick={() => go({ item: itemUuid, card, design: 'new' })} className={btn}>+ Add one design</button>
          <button type="button" onClick={() => go({ item: itemUuid, card, design: 'many' })} className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800">+ Add many designs</button>
        </div>}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <input type="search" aria-label="Search designs" placeholder="Search by name or code" value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} className={field + ' min-w-[200px] flex-1'} />
        <select aria-label="Filter designs" value={filter} onChange={e => { setFilter(e.target.value); setLimit(PAGE); }} className={field}>
          <option value="all">All ({rows.length})</option>
          {wedding && <option value="none">No designs yet</option>}
          <option value="needs">Needs photos ({needs})</option>
          <option value="templates">No template yet</option>
          {Object.entries(STATUS).map(([k, [t]]) => <option key={k} value={k}>{t}</option>)}
        </select>
      </div>
      {notice && <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{notice}</div>}
      {data?.item?.cardStatus === 'hidden' && <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This card is hidden on sanjusk.in, so its designs are hidden too. Open “Card photos and show/hide” to show it.</p>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.slice(0, limit).map(r => {
          const id = wedding ? r.cardRef : r.designUuid;
          return (
            <div key={id} className="rounded-2xl border border-gray-200 bg-white shadow-sm hover:border-violet-300">
            <button type="button" onClick={() => go(wedding ? { item: itemUuid, card: r.cardRef } : { item: itemUuid, card, design: id })}
              className="flex w-full items-center gap-3 p-3 text-left">
              {r.thumbnail ? <img src={thumb(r.thumbnail)} alt="" loading="lazy" className="h-16 w-16 flex-none rounded-lg object-cover" />
                : <span className="flex h-16 w-16 flex-none items-center justify-center rounded-lg bg-amber-50 text-center text-[10px] font-semibold text-amber-800">Needs photos</span>}
              <span className="min-w-0">
                <span className="block truncate font-semibold text-gray-900">{r.name}{r.code && !wedding ? ` · ${r.code}` : ''}</span>
                <span className="block text-xs text-gray-500">
                  {r.photos + (r.cardPhotos || 0)} photo{r.photos + (r.cardPhotos || 0) === 1 ? '' : 's'} · {r.templates} template{r.templates === 1 ? '' : 's'}
                </span>
                <span className="mt-1 inline-block">{!wedding ? <Badge status={r.status} /> : r.hidden ? <Badge status="hidden" />
                  : <span className={'text-xs font-semibold ' + (r.liveDesigns ? 'text-green-800' : 'text-gray-500')}>{r.designs ? `${r.liveDesigns} of ${r.designs} design${r.designs === 1 ? '' : 's'} on the website` : 'No designs yet'}</span>}</span>
              </span>
            </button>
            {!wedding && shown.length === rows.length && rows.length > 1 && (
              <div className="flex justify-end gap-1 px-3 pb-2">
                <button type="button" className="rounded px-2 text-sm font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-30" disabled={r === rows[0]} onClick={() => moveDesign(r, -1)} aria-label={`Show ${r.name} earlier`}>← Earlier</button>
                <button type="button" className="rounded px-2 text-sm font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-30" disabled={r === rows[rows.length - 1]} onClick={() => moveDesign(r, 1)} aria-label={`Show ${r.name} later`}>Later →</button>
              </div>
            )}
            </div>
          );
        })}
      </div>
      {moreRow}
      {state === 'loading' && <p role="status" className="p-6 text-center text-gray-500">Loading designs…</p>}
      {state === 'ready' && !shown.length && <p className="p-6 text-center text-gray-500">{rows.length ? 'Nothing matches.' : card ? 'No designs yet. Until you add one, sanjusk.in shows this card once, with its own photos.' : 'No designs yet. Add the first one.'}</p>}
      {state === 'error' && <p className="p-6 text-center"><button type="button" className={btn} onClick={loadDesigns}>Try again</button></p>}
    </div>
  );
}

WebsiteDesignsPanel.propTypes = { initialItem: PropTypes.string };
