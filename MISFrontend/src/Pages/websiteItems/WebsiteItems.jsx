import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../apiClient.js';

// "Website Items": the sanjusk.in product list and Add product screen, inside
// MIS. Every row is a real MIS item; what is saved here appears on sanjusk.in.

const WebsiteItemForm = lazy(() => import('./WebsiteItemForm'));

const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const thumb = url => (url && url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_fill,w_96,h_96,f_auto,q_auto/') : url);
const message = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;
const STATUS = { published: ['Published', 'bg-green-100 text-green-800'], draft: ['Draft', 'bg-gray-100 text-gray-700'], hidden: ['Hidden', 'bg-amber-100 text-amber-800'] };

export default function WebsiteItems() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const open = params.get('item'); // 'new' or an Item_uuid
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading');
  const [notice, setNotice] = useState(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [group, setGroup] = useState('');
  const [images, setImages] = useState('all');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const { data } = await api.get('/api/website-items');
      setRows(data.result || []);
      setState('ready');
    } catch (e) {
      setNotice({ tone: 'error', text: message(e, 'Items could not be loaded.') });
      setState('error');
    }
  }, []);
  useEffect(() => { if (!open) load(); }, [open, load]);

  const go = id => navigate('/website-items' + (id ? '?item=' + encodeURIComponent(id) : ''));
  const groups = useMemo(() => [...new Set(rows.map(r => r.group).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter(r => (status === 'all' || r.status === status) && (!group || r.group === group) &&
      (images === 'all' || (images === 'missing' && !r.photos) || (images === 'has' && r.photos > 0)) &&
      (!term || [r.title, r.group, r.itemUuid].some(v => String(v || '').toLowerCase().includes(term))));
  }, [rows, q, status, group, images]);
  const counts = useMemo(() => rows.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {}), [rows]);

  if (open) {
    return (
      <div className="mx-auto max-w-6xl p-3 md:p-5">
        <Suspense fallback={<p role="status" className="p-4 text-gray-600">Opening the item form…</p>}>
          <WebsiteItemForm key={open} itemUuid={open === 'new' ? null : open} onDone={() => go(null)} />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-3 md:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Website Items</h2>
          <p className="text-sm text-gray-500">The same product form as the sanjusk.in dashboard. Items saved here are MIS items and show on sanjusk.in.</p>
        </div>
        <button type="button" onClick={() => go('new')} className="rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800">+ Add product</button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search items" placeholder="Search by name, group or ID" value={q} onChange={e => setQ(e.target.value)} className="min-w-[220px] flex-1 rounded-xl border border-gray-300 px-3 py-2 text-sm" />
        <select aria-label="Filter by status" value={status} onChange={e => setStatus(e.target.value)} className="rounded-xl border border-gray-300 px-3 py-2 text-sm">
          <option value="all">All statuses ({rows.length})</option>
          {Object.entries(STATUS).map(([k, [t]]) => <option key={k} value={k}>{t} ({counts[k] || 0})</option>)}
        </select>
        <select aria-label="Filter by group" value={group} onChange={e => setGroup(e.target.value)} className="rounded-xl border border-gray-300 px-3 py-2 text-sm">
          <option value="">All categories</option>
          {groups.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
        <select aria-label="Filter by photos" value={images} onChange={e => setImages(e.target.value)} className="rounded-xl border border-gray-300 px-3 py-2 text-sm">
          <option value="all">Any photos</option>
          <option value="missing">No photos</option>
          <option value="has">Has photos</option>
        </select>
      </div>

      {notice && <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{notice.text}</div>}

      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
              <th className="px-3 py-3">Product</th>
              <th className="px-3 py-3">Category</th>
              <th className="px-3 py-3">From</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.itemUuid} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="px-3 py-2">
                  <div className="flex items-center gap-3">
                    {r.thumbnail ? <img src={thumb(r.thumbnail)} alt="" className="h-12 w-12 rounded-lg object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-gray-100 text-[10px] text-gray-500">No photo</span>}
                    <div>
                      <button type="button" className="text-left font-semibold text-gray-900 hover:text-violet-700 hover:underline" onClick={() => go(r.itemUuid)}>{r.title}</button>
                      <p className="text-xs text-gray-500">{r.photos} photo{r.photos === 1 ? '' : 's'}{r.createdWithForm ? ' · added from this screen' : ''}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2">{r.group || '—'}</td>
                <td className="px-3 py-2 font-semibold text-green-700">{r.price != null ? '₹' + r.price + (r.pricingType === 'per_sqft' ? '/sq ft' : '') : <span className="font-normal text-gray-500">Ask for price</span>}</td>
                <td className="px-3 py-2"><span className={'rounded-full px-2 py-0.5 text-xs font-bold ' + (STATUS[r.status] || STATUS.draft)[1]}>{(STATUS[r.status] || STATUS.draft)[0]}</span></td>
                <td className="px-3 py-2 text-right"><button type="button" className={btn} onClick={() => go(r.itemUuid)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {state === 'loading' && <p role="status" className="p-6 text-center text-gray-500">Loading items…</p>}
        {state === 'ready' && !shown.length && <p className="p-6 text-center text-gray-500">{rows.length ? 'No items match these filters.' : 'No items yet. Add the first one.'}</p>}
        {state === 'error' && <p className="p-6 text-center"><button type="button" className={btn} onClick={load}>Try again</button></p>}
      </div>
    </div>
  );
}
