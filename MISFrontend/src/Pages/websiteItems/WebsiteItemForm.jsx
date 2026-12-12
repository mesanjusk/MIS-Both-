import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PropTypes from 'prop-types';
import api from '../../apiClient.js';
import UploadButton from './UploadButton';
import {
  BADGES, DELIVERY_METHODS, DIGITAL_FORMATS, DISPLAY_KINDS, PRODUCT_TYPES, RENDERERS, STATUSES, TABS, TEMPLATE_ROLES, UNITS,
  catalogueOrder, emptyForm, formProblems, fromPrice, fromView, slugify, tabFor, toPayload, withStandardValues,
} from './itemFormModel';

// Same fields as the sanjusk.in admin "Add product" screen, split into tabs
// (details, pricing, images, template images, size & print, files & delivery,
// SEO, publish). Blank fields start with standard values that can be changed
// later. Saves a real MIS Item (+ Rate Card) and its website details.

const input = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-200 disabled:bg-gray-50 disabled:text-gray-600';
const label = 'block text-sm font-medium text-gray-700';
const hint = 'mt-1 text-xs text-gray-500';
const card = 'scroll-mt-24 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm';
const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const thumb = url => (url && url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_limit,w_200,h_200,f_auto,q_auto/') : url);
const message = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;
const rupees = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

function Section({ id, title, intro, children, problems }) {
  return (
    <section id={'pf-' + id} className={card} aria-labelledby={'pf-h-' + id}>
      <h3 id={'pf-h-' + id} className="mb-1 text-lg font-bold text-gray-900">{title}</h3>
      {intro && <p className="mb-4 text-sm text-gray-600">{intro}</p>}
      {!intro && <div className="mb-3" />}
      {problems?.length > 0 && <ul className="mb-3 list-disc rounded-lg bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900">{problems.map(p => <li key={p}>{p}</li>)}</ul>}
      {children}
    </section>
  );
}

const Field = ({ text, help, children, className = '' }) => (
  <label className={label + ' ' + className}>{text}{children}{help && <span className={hint + ' block font-normal'}>{help}</span>}</label>
);

export default function WebsiteItemForm({ itemUuid, onDone }) {
  const navigate = useNavigate();
  const [form, setForm] = useState(emptyForm);
  const [saved, setSaved] = useState(null);
  const [state, setState] = useState({ status: itemUuid ? 'loading' : 'ready', message: '' });
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null);
  const [cats, setCats] = useState({ categories: [], subcategories: [], units: ['Nos'] });
  const [preview, setPreview] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [tab, setTab] = useState('basic');
  const [filledNote, setFilledNote] = useState([]);
  // Keep the chosen tab visible in the scrolling tab bar on phones.
  useEffect(() => { document.getElementById('pf-tab-' + tab)?.scrollIntoView?.({ block: 'nearest', inline: 'center' }); }, [tab]);

  // ---- load ----------------------------------------------------------------------
  useEffect(() => {
    api.get('/api/website-items/options')
      .then(({ data }) => setCats(data.result))
      .catch(() => setNotice({ tone: 'error', text: 'Categories could not be loaded. Reload to try again.' }));
  }, []);

  const load = useCallback(async () => {
    if (!itemUuid) {
      // A new item starts with standard values; nothing is "unsaved" yet.
      const { form: f } = withStandardValues(emptyForm());
      setForm(f); setSaved(JSON.stringify(toPayload(f))); setFilledNote([]);
      return;
    }
    setState({ status: 'loading', message: '' });
    try {
      const { data } = await api.get('/api/website-items/' + encodeURIComponent(itemUuid));
      const loaded = fromView(data.result);
      // Blank fields get standard values. The saved baseline stays the loaded
      // item, so the filled values show as unsaved changes until saved.
      const { form: f, filled } = withStandardValues(loaded, { categoryName: loaded.groupName });
      setForm(f);
      setSaved(JSON.stringify(toPayload(loaded)));
      setFilledNote(filled);
      setState({ status: 'ready', message: '' });
    } catch (e) {
      setState({ status: 'error', message: message(e, 'This item could not be loaded.') });
    }
  }, [itemUuid]);
  useEffect(() => { load(); }, [load]);

  const dirty = saved !== null && JSON.stringify(toPayload(form)) !== saved;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ---- editing helpers ----------------------------------------------------------------
  const set = (section, patch) => setForm(f => ({ ...f, [section]: { ...f[section], ...patch } }));
  const setBasic = patch => set('basic', patch);
  const subcats = useMemo(() => cats.subcategories.filter(s => String(s.categoryId) === String(form.basic.category)), [cats.subcategories, form.basic.category]);
  const problems = formProblems(form, { publishing: true });
  const draftProblems = formProblems(form);
  const problemsFor = id => (showProblems ? problems.filter(p => p[0] === id).map(p => p[1]) : []);
  const categoryName = (cats.categories.find(c => String(c._id) === String(form.basic.category))?.name) || form.groupName;
  const fillStandard = () => {
    const { form: next, filled } = withStandardValues(form, { categoryName });
    setForm(next);
    setFilledNote(filled);
  };
  const setTier = (i, patch) => setBasic({ quantityPricing: form.basic.quantityPricing.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const quickTiers = () => {
    const q = [100, 200, 500, 1000, 2000];
    setBasic({ quantityPricing: q.map((min, i) => ({ minQty: min, maxQty: i < q.length - 1 ? q[i + 1] - 1 : '', price: '' })) });
  };

  const addDisplay = uploaded => setForm(f => {
    const items = [...f.displayMedia.items];
    for (const a of uploaded) {
      const kind = !items.some(i => i.kind === 'thumbnail') && !items.length ? 'thumbnail' : 'photo';
      items.push({ url: a.url, publicId: a.publicId, kind, alt: '' });
    }
    return { ...f, displayMedia: { ...f.displayMedia, items: items.slice(0, 12) } };
  });
  const updateDisplay = (i, patch) => set('displayMedia', { items: form.displayMedia.items.map((x, j) => {
    if (j === i) return { ...x, ...patch };
    // Only one thumbnail: the previous one becomes a photo.
    return patch.kind === 'thumbnail' && x.kind === 'thumbnail' ? { ...x, kind: 'photo' } : x;
  }) });
  const moveDisplay = (i, d) => {
    const items = [...form.displayMedia.items];
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    set('displayMedia', { items });
  };
  const addTemplate = uploaded => setForm(f => ({
    ...f,
    templateMedia: [...f.templateMedia, ...uploaded.map(a => ({
      url: a.url, publicId: a.publicId, name: a.name || '',
      role: /\.svg($|\?)/i.test(a.url) || a.format === 'svg' ? 'svg' : a.format === 'png' ? 'png' : (f.templateMedia.length ? 'page' : 'blank'),
      page: f.templateMedia.filter(t => t.role === 'page').length + 1,
    }))].slice(0, 40),
  }));
  const updateTemplate = (i, patch) => setForm(f => ({ ...f, templateMedia: f.templateMedia.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const uploadError = text => setNotice({ tone: 'error', text });

  // ---- saving ---------------------------------------------------------------------------
  async function save(status) {
    setShowProblems(status === 'published');
    const blocking = status === 'published' ? problems : draftProblems;
    if (blocking.length) {
      setNotice({ tone: 'error', text: blocking.map(p => p[1]).join(' ') });
      setTab(tabFor(blocking[0][0]));
      return;
    }
    setBusy(status);
    setNotice(null);
    try {
      const body = toPayload(form, status);
      const { data } = form.id
        ? await api.put('/api/website-items/' + encodeURIComponent(form.id), body)
        : await api.post('/api/website-items', body);
      const next = fromView(data.result);
      setForm(next);
      setSaved(JSON.stringify(toPayload(next)));
      setFilledNote([]);
      if (!form.id) navigate('/website-items?item=' + encodeURIComponent(next.id), { replace: true });
      setNotice({ tone: 'ok', text: {
        published: 'Saved in MIS and published. Customers can see it on sanjusk.in within a minute.',
        hidden: 'Saved in MIS and hidden from the website.',
        draft: 'Saved in MIS as a draft. It is not on the website.',
      }[next.status] });
    } catch (e) {
      setNotice({ tone: 'error', text: message(e, 'The item could not be saved.') });
    } finally {
      setBusy('');
    }
  }

  const back = () => {
    if (dirty && !window.confirm('You have unsaved changes. Leave without saving?')) return;
    onDone();
  };

  if (state.status === 'loading') return <p role="status" className="p-6 text-gray-600">Loading item…</p>;
  if (state.status === 'error') return (
    <div className="rounded-2xl border border-red-200 bg-red-50 p-6">
      <p role="alert" className="text-red-800">{state.message}</p>
      <div className="mt-3 flex gap-2"><button type="button" className={btn} onClick={load}>Try again</button><button type="button" className={btn} onClick={onDone}>Back to items</button></div>
    </div>
  );

  const b = form.basic, p = form.production, s = form.seo;
  const shown = catalogueOrder(form.displayMedia.items);
  const digital = b.productType !== 'physical';
  const seoTitle = s.seoTitle || b.title;
  const seoDesc = s.seoDescription || b.description.slice(0, 160);
  const isPublished = form.status === 'published';
  const locked = !form.editableMaster; // existing MIS item: name, group and price are changed in MIS masters
  const sqft = b.pricingType === 'per_sqft';

  const tabIndex = TABS.findIndex(([id]) => id === tab);
  const tabProblems = id => (showProblems ? problems : draftProblems).filter(x => tabFor(x[0]) === id).length;

  return (
    <div className="pb-28">
      {/* header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <button type="button" onClick={back} className="text-sm font-semibold text-violet-700 hover:underline">← All items</button>
          <h2 className="mt-1 text-2xl font-bold text-gray-900">{form.id ? b.title || 'Untitled item' : 'New item'}</h2>
          <p className="text-xs text-gray-500">
            {form.id ? <>Item UUID <code className="rounded bg-gray-100 px-1">{form.id}</code> · the same item in MIS orders, rate cards and sanjusk.in</> : 'Saving creates the item in MIS (Item master and Rate Card) and its page on sanjusk.in.'}
          </p>
        </div>
        <span className={'rounded-full px-3 py-1 text-xs font-bold ' + ({ published: 'bg-green-100 text-green-800', draft: 'bg-gray-100 text-gray-700', hidden: 'bg-amber-100 text-amber-800' }[form.status])}>
          {{ published: 'Published', draft: 'Draft', hidden: 'Hidden' }[form.status]}{dirty ? ' · unsaved changes' : ''}
        </span>
      </div>

      {notice && <div role={notice.tone === 'error' ? 'alert' : 'status'} className={'mb-3 rounded-xl border p-3 text-sm ' + (notice.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800')}>{notice.text}</div>}
      {filledNote.length > 0 && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          <span>Standard values were filled in for blank fields: <strong>{filledNote.join(', ')}</strong>. Change any of them now or later, then save.</span>
          <button type="button" className="ml-auto text-sm font-semibold underline" onClick={() => setFilledNote([])}>OK</button>
        </div>
      )}

      {/* tabs */}
      <div role="tablist" aria-label="Item details" className="sticky top-0 z-30 -mx-1 mb-4 flex gap-1 overflow-x-auto border-b border-gray-200 bg-white/95 px-1 pt-1 backdrop-blur">
        {TABS.map(([id, title], i) => {
          const n = tabProblems(id);
          const active = id === tab;
          return (
            <button key={id} type="button" role="tab" id={'pf-tab-' + id} aria-selected={active} aria-controls="pf-panel" onClick={() => setTab(id)}
              className={'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2 text-sm font-semibold ' + (active ? 'border-violet-600 text-violet-800' : 'border-transparent text-gray-600 hover:text-gray-900')}>
              <span className={'inline-flex h-5 w-5 items-center justify-center rounded-full text-xs ' + (active ? 'bg-violet-600 text-white' : 'bg-gray-100 text-gray-600')}>{i + 1}</span>
              {title}
              {id === 'display' && form.displayMedia.items.length > 0 && <span className="text-xs font-normal text-gray-500">({form.displayMedia.items.length})</span>}
              {id === 'template' && form.templateMedia.length > 0 && <span className="text-xs font-normal text-gray-500">({form.templateMedia.length})</span>}
              {n > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-xs font-bold text-amber-800" aria-label={n + ' to fix'}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div id="pf-panel" role="tabpanel" aria-labelledby={'pf-tab-' + tab} className="space-y-5">
        {tab === 'basic' && (
          <Section id="basic" title="Product details" problems={problemsFor('basic')}>
            {locked && (
              <p className="mb-4 rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
                This item already exists in MIS{form.groupName ? ' (group ' + form.groupName + ')' : ''}. Its name, category and price are kept as they are here;
                change them in <Link to="/addItem" className="font-semibold underline">Add Item</Link> or <Link to="/rate-cards" className="font-semibold underline">Rate Card Master</Link>.
                Everything else on this page is saved for the website.
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <Field text="Product name *" className="md:col-span-2">
                <input className={input} value={b.title} maxLength={140} disabled={locked} onChange={e => setBasic({ title: e.target.value })} onBlur={() => { if (form.basic.title.trim() && !form.basic.description.trim()) fillStandard(); }} required />
              </Field>
              <Field text="Product code / SKU" help="Letters, numbers, - and _.">
                <input className={input + ' uppercase'} value={b.sku} maxLength={40} onChange={e => setBasic({ sku: e.target.value.toUpperCase() })} placeholder="e.g. WC-101" />
              </Field>
              <Field text="Badge">
                <select className={input} value={b.badge} onChange={e => setBasic({ badge: e.target.value })}>{BADGES.map(x => <option key={x} value={x}>{x || 'No badge'}</option>)}</select>
              </Field>
              <Field text="Category *" help={locked ? undefined : 'MIS item groups.'}>
                <select className={input} value={b.category} disabled={locked} onChange={e => setBasic({ category: e.target.value, subcategory: '' })}>
                  <option value="">{locked && form.groupName ? form.groupName : 'Choose a category'}</option>
                  {cats.categories.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                </select>
              </Field>
              <Field text="Subcategory">
                <select className={input} value={b.subcategory} onChange={e => setBasic({ subcategory: e.target.value })} disabled={locked || !b.category}>
                  <option value="">{b.category ? (subcats.length ? 'None' : 'No subcategories in this category') : 'Choose a category first'}</option>
                  {subcats.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                </select>
              </Field>
              <Field text="Product type">
                <select className={input} value={b.productType} onChange={e => setBasic({ productType: e.target.value })}>{PRODUCT_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
              </Field>
              <Field text="Specialised renderer" help="The same form is used for every product type.">
                <select className={input} value={b.renderer} onChange={e => setBasic({ renderer: e.target.value })}>{RENDERERS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
              </Field>
              <Field text="Description" className="md:col-span-2" help="Shown on the product page. Required to publish.">
                <textarea className={input} rows={4} maxLength={5000} value={b.description} onChange={e => setBasic({ description: e.target.value })} />
              </Field>
              <Field text="Size"><input className={input} value={b.size} maxLength={120} onChange={e => setBasic({ size: e.target.value })} placeholder="e.g. 5 × 7 in, A4" /></Field>
              <Field text="Material"><input className={input} value={b.material} maxLength={160} onChange={e => setBasic({ material: e.target.value })} placeholder="e.g. 300 GSM art card" /></Field>
              <Field text="Customisation details" className="md:col-span-2">
                <textarea className={input} rows={2} maxLength={1000} value={b.customizationDetails} onChange={e => setBasic({ customizationDetails: e.target.value })} placeholder="What customers can change: names, dates, photo…" />
              </Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" className={btn} onClick={fillStandard}>Fill blank fields with standard values</button>
              <span className={hint + ' mt-0'}>Only empty fields are filled. Name, category and price are never changed.</span>
            </div>
          </Section>
        )}

        {tab === 'pricing' && (
          <Section id="pricing" title="Pricing" intro="Saved as this item’s MIS Rate Card, so the MIS rate calculator, orders and sanjusk.in all use the same price." problems={problemsFor('pricing')}>
            {locked && <p className="mb-4 rounded-lg bg-sky-50 p-3 text-sm text-sky-900">Prices for this existing MIS item are changed in <Link to="/rate-cards" className="font-semibold underline">Rate Card Master</Link>.</p>}
            {sqft ? (
              <p className="text-sm text-gray-700">Priced per square foot in Rate Card Master: <strong>{rupees(b.ratePerSqft)} per sq ft</strong>{b.gstPercent !== '' ? ' + ' + b.gstPercent + '% GST' : ''}.</p>
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-3">
                  <Field text="Base price per piece (₹)" help="Used when there are no quantity slabs. Leave blank to show “Ask for price”.">
                    <input className={input} inputMode="decimal" value={b.price} disabled={locked} onChange={e => /^\d*\.?\d{0,2}$/.test(e.target.value) && setBasic({ price: e.target.value })} />
                  </Field>
                  <Field text="GST %">
                    <input className={input} inputMode="decimal" value={b.gstPercent} disabled={locked} onChange={e => /^\d{0,3}\.?\d{0,2}$/.test(e.target.value) && setBasic({ gstPercent: e.target.value })} placeholder="e.g. 18" />
                  </Field>
                  <Field text="Unit">
                    <select className={input} value={b.unit} disabled={locked} onChange={e => setBasic({ unit: e.target.value })}>{[...new Set([b.unit, ...cats.units])].map(u => <option key={u}>{u}</option>)}</select>
                  </Field>
                </div>
                <div className="mt-2 text-sm text-gray-600">{fromPrice(form) > 0 ? <>Website shows: <strong>from {rupees(fromPrice(form))}</strong> per piece</> : 'Website shows: Ask for price'}</div>
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <caption className="sr-only">Quantity price slabs</caption>
                    <thead><tr className="text-left text-xs uppercase text-gray-500"><th className="py-1 pr-2">From qty</th><th className="py-1 pr-2">To qty (blank = and more)</th><th className="py-1 pr-2">Price per piece (₹)</th><th /></tr></thead>
                    <tbody>
                      {b.quantityPricing.map((t, i) => (
                        <tr key={i}>
                          <td className="py-1 pr-2"><input aria-label={'Slab ' + (i + 1) + ' from quantity'} className={input} disabled={locked} inputMode="numeric" value={t.minQty} onChange={e => /^\d*$/.test(e.target.value) && setTier(i, { minQty: e.target.value })} /></td>
                          <td className="py-1 pr-2"><input aria-label={'Slab ' + (i + 1) + ' to quantity'} className={input} disabled={locked} inputMode="numeric" value={t.maxQty} onChange={e => /^\d*$/.test(e.target.value) && setTier(i, { maxQty: e.target.value })} /></td>
                          <td className="py-1 pr-2"><input aria-label={'Slab ' + (i + 1) + ' price'} className={input} disabled={locked} inputMode="decimal" value={t.price} onChange={e => /^\d*\.?\d{0,2}$/.test(e.target.value) && setTier(i, { price: e.target.value })} /></td>
                          <td className="py-1">{!locked && <button type="button" className="text-sm text-red-600" onClick={() => setBasic({ quantityPricing: b.quantityPricing.filter((_, j) => j !== i) })} aria-label={'Remove slab ' + (i + 1)}>Remove</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!locked && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className={btn} onClick={() => setBasic({ quantityPricing: [...b.quantityPricing, { minQty: '', maxQty: '', price: '' }] })} disabled={b.quantityPricing.length >= 24}>+ Add slab</button>
                      {!b.quantityPricing.length && <button type="button" className={btn} onClick={quickTiers}>Quick slabs: 100 / 200 / 500 / 1000 / 2000</button>}
                    </div>
                  )}
                </div>
                <p className={hint}>Saved as this item’s MIS Rate Card, so the MIS rate calculator, orders and sanjusk.in all use the same price.</p>
              </>
            )}
          </Section>
        )}

        {tab === 'display' && (
          <Section id="display" title="Product images" intro="Real photos, mockups, finished samples and the catalogue cover. These are what customers see on the website, cover first." problems={problemsFor('display')}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {form.displayMedia.items.map((item, i) => (
                <li key={item.publicId || item.url} className="flex flex-col gap-2 rounded-xl border border-gray-200 p-2">
                  <div className="relative">
                    <img src={thumb(item.url)} alt="" className="aspect-square w-full rounded-lg bg-gray-50 object-cover" />
                    {item.kind === 'thumbnail' && <span className="absolute left-2 top-2 rounded bg-violet-600 px-2 py-0.5 text-xs font-bold text-white">Cover</span>}
                  </div>
                  <div className="grid gap-2">
                    <select aria-label="Media type" className={input + ' mt-0'} value={item.kind} onChange={e => updateDisplay(i, { kind: e.target.value })}>
                      {DISPLAY_KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </select>
                    <input aria-label="Image description for search engines and screen readers" className={input + ' mt-0'} maxLength={160} placeholder="Describe the image" value={item.alt} onChange={e => updateDisplay(i, { alt: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" className={btn} onClick={() => moveDisplay(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                    <button type="button" className={btn} onClick={() => moveDisplay(i, 1)} disabled={i === form.displayMedia.items.length - 1} aria-label="Move down">↓</button>
                    <button type="button" className={btn + ' text-red-600'} onClick={() => set('displayMedia', { items: form.displayMedia.items.filter((_, j) => j !== i) })}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
            {!form.displayMedia.items.length && <p className="rounded-xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500">No display media yet.</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <UploadButton purpose="display" label="+ Add photos, mockups or samples" max={12 - form.displayMedia.items.length} disabled={form.displayMedia.items.length >= 12} onUploaded={addDisplay} onError={uploadError} />
            </div>
            {shown.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">On the website, in this order</p>
                <div className="mt-1 flex gap-2">{shown.map(item => <img key={item.publicId || item.url} src={thumb(item.url)} alt="" className="h-20 w-20 rounded-lg object-cover ring-1 ring-gray-200" />)}</div>
              </div>
            )}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <Field text="YouTube video link (optional)"><input className={input} value={form.displayMedia.youtubeUrl} onChange={e => set('displayMedia', { youtubeUrl: e.target.value })} placeholder="https://youtube.com/…" /></Field>
              <Field text="Instagram link (optional)"><input className={input} value={form.displayMedia.instagramUrl} onChange={e => set('displayMedia', { instagramUrl: e.target.value })} placeholder="https://instagram.com/…" /></Field>
            </div>
          </Section>
        )}

        {tab === 'template' && (
          <Section id="template" title="Template images" intro="Blank artwork, front and back designs, extra pages, transparent PNGs, SVG elements, backgrounds, decorations and logos for SK Design Studio. These are never shown as catalogue covers." problems={problemsFor('template')}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {form.templateMedia.map((t, i) => (
                <li key={(t.publicId || t.url) + i} className="flex flex-col gap-2 rounded-xl border border-gray-200 p-2">
                  <img src={thumb(t.url)} alt="" className="aspect-square w-full rounded-lg bg-[repeating-conic-gradient(#f3f4f6_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] object-contain" />
                  <span className="truncate text-sm">{t.name || 'Artwork'}</span>
                  <select aria-label="Use in the template as" className={input + ' mt-0'} value={t.role} onChange={e => updateTemplate(i, { role: e.target.value })}>{TEMPLATE_ROLES.map(([v, x]) => <option key={v} value={v}>{x}</option>)}</select>
                  {t.role === 'page' && <label className="text-sm">Page <input aria-label="Page number" className={input + ' mt-0 inline-block w-20'} inputMode="numeric" value={t.page ?? 1} onChange={e => /^\d{0,3}$/.test(e.target.value) && updateTemplate(i, { page: e.target.value })} /></label>}
                  <button type="button" className={btn + ' text-red-600'} onClick={() => setForm(f => ({ ...f, templateMedia: f.templateMedia.filter((_, j) => j !== i) }))}>Remove</button>
                </li>
              ))}
            </ul>
            {!form.templateMedia.length && <p className="rounded-xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500">No template media yet.</p>}
            <div className="mt-3"><UploadButton purpose="template" label="+ Add template artwork" max={40 - form.templateMedia.length} disabled={form.templateMedia.length >= 40} onUploaded={addTemplate} onError={uploadError} /></div>
          </Section>
        )}

        {tab === 'print' && (
          <>
            <Section id="design" title="Design size" problems={problemsFor('design')}>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field text="Unit"><select className={input} value={form.design.unit} onChange={e => set('design', { unit: e.target.value })}>{UNITS.map(u => <option key={u}>{u}</option>)}</select></Field>
              <Field text="Width"><input className={input} inputMode="decimal" value={form.design.width} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('design', { width: e.target.value })} /></Field>
              <Field text="Height"><input className={input} inputMode="decimal" value={form.design.height} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('design', { height: e.target.value })} /></Field>
              <Field text="Pages"><input className={input} inputMode="numeric" value={form.design.pages} onChange={e => /^\d{0,2}$/.test(e.target.value) && set('design', { pages: e.target.value })} /></Field>
            </div>
            {p.printWidth !== '' && p.printHeight !== '' && <button type="button" className="mt-2 text-sm font-semibold text-violet-700 underline" onClick={() => set('design', { unit: p.unit, width: String(p.printWidth), height: String(p.printHeight) })}>Use the print size below</button>}
            <p className={hint}>Used when the design template is created. The SK Design Studio template itself (editable text, locked layers, fonts and colours) is still made on sanjusk.in.</p>
            </Section>
            <Section id="production" title="Print settings" problems={problemsFor('production')}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field text="Unit"><select className={input} value={p.unit} onChange={e => set('production', { unit: e.target.value })}>{UNITS.map(u => <option key={u}>{u}</option>)}</select></Field>
              <Field text="Print width"><input className={input} inputMode="decimal" value={p.printWidth} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('production', { printWidth: e.target.value })} /></Field>
              <Field text="Print height"><input className={input} inputMode="decimal" value={p.printHeight} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('production', { printHeight: e.target.value })} /></Field>
              <Field text="DPI" help="Resolution artwork should have at print size (72–1200)."><input className={input} inputMode="numeric" value={p.dpi} onChange={e => /^\d{0,4}$/.test(e.target.value) && set('production', { dpi: e.target.value })} /></Field>
              <Field text={'Bleed (' + p.unit + ')'}><input className={input} inputMode="decimal" value={p.bleed} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('production', { bleed: e.target.value })} /></Field>
              <Field text={'Safe margin (' + p.unit + ')'}><input className={input} inputMode="decimal" value={p.safeMargin} onChange={e => /^\d*\.?\d{0,3}$/.test(e.target.value) && set('production', { safeMargin: e.target.value })} /></Field>
              <Field text="Paper size"><input className={input} maxLength={60} value={p.paperSize} onChange={e => set('production', { paperSize: e.target.value })} placeholder="e.g. A4, 12 × 18 in" /></Field>
              <Field text="Paper / material"><input className={input} maxLength={120} value={p.paperMaterial} onChange={e => set('production', { paperMaterial: e.target.value })} placeholder="e.g. 300 GSM art card" /></Field>
              <Field text="Printing sides"><select className={input} value={p.duplex} onChange={e => set('production', { duplex: e.target.value })}><option value="single">Single-sided</option><option value="double">Double-sided (duplex)</option></select></Field>
            </div>
            </Section>
          </>
        )}

        {tab === 'delivery' && (
          <Section id="formats" title="Files & delivery" problems={problemsFor('formats')}>
            <fieldset className="mt-1">
              <legend className={label}>Digital output formats{digital ? ' *' : ''}</legend>
              <div className="mt-1 flex flex-wrap gap-4">{DIGITAL_FORMATS.map(([v, t]) => (
                <label key={v} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.digitalFormats.includes(v)} onChange={e => set('production', { digitalFormats: e.target.checked ? [...p.digitalFormats, v] : p.digitalFormats.filter(x => x !== v) })} /> {t}</label>
              ))}</div>
              <p className={hint}>Digital files are RGB. CMYK and PDF/X output are not available yet.</p>
            </fieldset>
            <fieldset className="mt-4">
              <legend className={label}>Delivery methods</legend>
              <div className="mt-1 flex flex-wrap gap-4">{DELIVERY_METHODS.filter(([v]) => b.productType !== 'digital' || ['digital', 'whatsapp'].includes(v)).map(([v, t]) => (
                <label key={v} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.deliveryMethods.includes(v)} onChange={e => set('production', { deliveryMethods: e.target.checked ? [...p.deliveryMethods, v] : p.deliveryMethods.filter(x => x !== v) })} /> {t}</label>
              ))}</div>
            </fieldset>
          </Section>
        )}

        {tab === 'seo' && (
          <Section id="seo" title="Search engines and URL" problems={problemsFor('seo')}>
            <div className="grid gap-4">
              <Field text={'SEO title (' + s.seoTitle.length + '/70)'} help="Leave blank to use the product name.">
                <input className={input} maxLength={70} value={s.seoTitle} onChange={e => set('seo', { seoTitle: e.target.value })} placeholder={b.title} />
              </Field>
              <Field text={'SEO description (' + s.seoDescription.length + '/170)'} help="One or two sentences for Google results. Leave blank to use the start of the description.">
                <textarea className={input} rows={2} maxLength={170} value={s.seoDescription} onChange={e => set('seo', { seoDescription: e.target.value })} />
              </Field>
              <Field text="SEO keywords" help="Comma-separated, e.g. wedding card Gondia, laser cut invitation">
                <input className={input} maxLength={300} value={s.seoKeywords} onChange={e => set('seo', { seoKeywords: e.target.value })} />
              </Field>
              <Field text="URL slug" help={form.id && isPublished ? 'Changing the URL of a published product breaks links already shared or indexed.' : 'Leave blank to create one from the product name when saving.'}>
                <div className="mt-1 flex gap-2">
                  <span className="self-center whitespace-nowrap text-sm text-gray-500">sanjusk.in/catalogue/</span>
                  <input className={input + ' mt-0'} maxLength={90} value={s.slug} onChange={e => set('seo', { slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
                  <button type="button" className={btn} onClick={() => set('seo', { slug: slugify(b.title) })} disabled={!b.title}>From name</button>
                </div>
              </Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.searchIndexable} onChange={e => set('seo', { searchIndexable: e.target.checked })} /> Allow search engines to index this product</label>
            </div>
            <div className="mt-4 rounded-xl border border-gray-200 p-3" aria-label="Search result preview">
              <p className="text-xs text-gray-500">Google preview</p>
              <p className="truncate text-xs text-green-800">www.sanjusk.in › catalogue › {s.slug || slugify(b.title) || 'product'}</p>
              <p className="truncate text-lg text-blue-800">{seoTitle || 'Product name'}</p>
              <p className="line-clamp-2 text-sm text-gray-700">{seoDesc || 'Add a description.'}</p>
            </div>
          </Section>
        )}

        {tab === 'publish' && (
          <Section id="publish" title="Save and publish">
            <fieldset>
              <legend className={label}>Status after “Save product”</legend>
              <div className="mt-2 space-y-2">{STATUSES.map(([v, t]) => (
                <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="pf-status" value={v} checked={form.status === v} onChange={() => setForm(f => ({ ...f, status: v }))} /> {t}</label>
              ))}</div>
            </fieldset>
            {problems.length > 0 && (
              <div className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-semibold">Before publishing:</p>
                <ul className="list-disc pl-5">{problems.map(([, t]) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </Section>
        )}

        <div className="flex justify-between">
          <button type="button" className={btn} disabled={tabIndex <= 0} onClick={() => setTab(TABS[tabIndex - 1][0])}>← {tabIndex > 0 ? TABS[tabIndex - 1][1] : 'Back'}</button>
          <button type="button" className={btn} disabled={tabIndex >= TABS.length - 1} onClick={() => setTab(TABS[tabIndex + 1][0])}>{tabIndex < TABS.length - 1 ? TABS[tabIndex + 1][1] : 'Next'} →</button>
        </div>
      </div>

      {/* action bar (section F) */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,.06)] backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-gray-500" role="status">{busy ? 'Saving…' : dirty ? 'Unsaved changes' : form.id ? 'All changes saved' : ''}</span>
          <button type="button" className={btn} onClick={() => setPreview(true)}>Preview product</button>
          <button type="button" className={btn} disabled={!!busy} onClick={() => save('draft')}>Save draft</button>
          <button type="button" className={btn} disabled={!!busy} onClick={() => save(form.status)}>Save product</button>
          <button type="button" className="rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-40" disabled={!!busy} onClick={() => save('published')}>{isPublished ? 'Save and keep published' : 'Save and publish'}</button>
        </div>
      </div>

      {preview && <Preview form={form} shown={shown} categories={[...cats.categories, ...cats.subcategories]} onClose={() => setPreview(false)} />}
    </div>
  );
}

function Preview({ form, shown, categories, onClose }) {
  const b = form.basic;
  const [index, setIndex] = useState(0);
  const cat = categories.find(c => String(c._id) === String(b.subcategory || b.category))?.name || form.groupName;
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const tiers = b.quantityPricing.filter(t => t.minQty && t.price);
  return (
    <div className="fixed inset-0 z-[1400] flex items-start justify-center overflow-y-auto bg-black/50 p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Product preview" className="w-full max-w-4xl rounded-2xl bg-white p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm text-gray-500">Preview of unsaved changes — how customers will see this product</p>
          <button type="button" onClick={onClose} className="rounded-full bg-gray-100 px-3 py-1 text-sm" aria-label="Close preview">✕</button>
        </div>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <div className="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-2xl bg-gray-100">
              {shown[index] ? <img src={shown[index].url} alt={shown[index].alt || b.title} className="h-full w-full object-cover" /> : <span className="text-sm text-gray-500">No display image</span>}
            </div>
            {shown.length > 1 && <div className="mt-2 flex gap-2">{shown.map((m, i) => <button type="button" key={i} onClick={() => setIndex(i)} aria-label={'Image ' + (i + 1)} className={'h-14 w-14 overflow-hidden rounded-lg ring-2 ' + (i === index ? 'ring-violet-600' : 'ring-transparent')}><img src={thumb(m.url)} alt="" className="h-full w-full object-cover" /></button>)}</div>}
          </div>
          <div>
            {cat && <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">{cat}</p>}
            <h2 className="mt-1 text-2xl font-bold text-gray-900">{b.title || 'Product name'}</h2>
            {b.badge && <span className="mt-1 inline-block rounded bg-rose-100 px-2 text-xs font-bold text-rose-700">{b.badge}</span>}
            <p className="mt-2 text-xl font-semibold text-green-700">{fromPrice(form) > 0 ? <>from {rupees(fromPrice(form))} <span className="text-sm font-normal text-gray-500">{b.pricingType === 'per_sqft' ? 'per sq ft' : 'per piece'}</span></> : 'Ask for price'}</p>
            <p className="mt-3 whitespace-pre-line text-sm text-gray-700">{b.description || 'No description yet.'}</p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {b.size && <><dt className="text-gray-500">Size</dt><dd>{b.size}</dd></>}
              {b.material && <><dt className="text-gray-500">Material</dt><dd>{b.material}</dd></>}
              {b.customizationDetails && <><dt className="text-gray-500">Customisation</dt><dd>{b.customizationDetails}</dd></>}
            </dl>
            {tiers.length > 0 && (
              <table className="mt-3 w-full text-sm"><caption className="text-left text-xs text-gray-500">Quantity pricing</caption><tbody>
                {tiers.map((t, i) => <tr key={i} className="border-t"><td className="py-1">{t.minQty}{t.maxQty ? '–' + t.maxQty : '+'} pieces</td><td className="py-1 text-right">{rupees(t.price)} each</td></tr>)}
              </tbody></table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

Section.propTypes = {
  id: PropTypes.string.isRequired, title: PropTypes.string.isRequired, intro: PropTypes.string,
  children: PropTypes.node, problems: PropTypes.arrayOf(PropTypes.string),
};
Field.propTypes = { text: PropTypes.string.isRequired, help: PropTypes.string, children: PropTypes.node, className: PropTypes.string };
WebsiteItemForm.propTypes = { itemUuid: PropTypes.string, onDone: PropTypes.func.isRequired };
Preview.propTypes = {
  form: PropTypes.shape({
    groupName: PropTypes.string,
    basic: PropTypes.shape({
      title: PropTypes.string, badge: PropTypes.string, pricingType: PropTypes.string, description: PropTypes.string,
      size: PropTypes.string, material: PropTypes.string, customizationDetails: PropTypes.string,
      category: PropTypes.string, subcategory: PropTypes.string, quantityPricing: PropTypes.array,
    }).isRequired,
  }).isRequired,
  shown: PropTypes.arrayOf(PropTypes.shape({ url: PropTypes.string, alt: PropTypes.string })).isRequired,
  categories: PropTypes.array.isRequired,
  onClose: PropTypes.func.isRequired,
};
