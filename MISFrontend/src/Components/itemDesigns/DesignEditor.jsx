import { useCallback, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../apiClient.js';
import DesignUpload from './DesignUpload';
import {
  FIELD_PRESETS, FIELD_TYPES, LIMITS, PHOTO_KINDS, SIDES, SIZE_UNITS, STATUSES,
  designProblems, emptyDesign, emptyTemplate, fieldKey, fromView, move, toPayload,
} from './designModel';

// One design: details, display photos, editable templates and private print
// files. Saved to the item_designs collection; the product item is unchanged.

const input = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-200 disabled:bg-gray-50 disabled:text-gray-600';
const small = 'rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm';
const label = 'block text-sm font-medium text-gray-700';
const card = 'rounded-2xl border border-gray-200 bg-white p-5 shadow-sm';
const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const link = 'text-sm font-semibold text-violet-700 hover:underline disabled:opacity-40';
const danger = 'text-sm font-semibold text-red-700 hover:underline';
const thumb = (url, w = 240) => (url && url.includes('/image/upload/') ? url.replace('/image/upload/', `/image/upload/c_limit,w_${w},h_${w},f_auto,q_auto/`) : url);
const message = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;

function Section({ title, hint, children }) {
  return (
    <section className={card}>
      <h3 className="text-lg font-bold text-gray-900">{title}</h3>
      {hint && <p className="mb-4 text-sm text-gray-500">{hint}</p>}
      {children}
    </section>
  );
}
Section.propTypes = { title: PropTypes.string.isRequired, hint: PropTypes.string, children: PropTypes.node };

export default function DesignEditor({ itemUuid, designUuid, cardRef = '', wedding, onSaved, onDone }) {
  const [d, setD] = useState(() => emptyDesign({ itemUuid }));
  const [saved, setSaved] = useState(null);
  const [cardInfo, setCardInfo] = useState(null); // { title, cardPhotos } for Wedding Cards
  const [state, setState] = useState('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [showProblems, setShowProblems] = useState(false);
  const [addons, setAddons] = useState([]); // add-on options of this item or card

  const load = useCallback(async () => {
    setState('loading');
    try {
      let next = emptyDesign({ itemUuid, cardRef, ...(wedding ? { weddingBrand: wedding.brand, weddingCode: wedding.code } : {}) });
      if (designUuid) next = fromView((await api.get('/api/item-designs/' + encodeURIComponent(designUuid))).data.result);
      if (next.weddingCode) {
        const { data } = await api.get('/api/item-designs', { params: { itemUuid } });
        const row = (data.result.designs || []).find(r => r.weddingBrand === next.weddingBrand && r.weddingCode === next.weddingCode);
        if (!row) throw new Error('This Wedding Card was not found.');
        // Opening a card that already has a design record: edit that record.
        if (!designUuid && row.designUuid) {
          next = fromView((await api.get('/api/item-designs/' + encodeURIComponent(row.designUuid))).data.result);
        }
        setCardInfo({ title: row.name, cardPhotos: row.cardPhotos || 0 });
        if (!next.name) next.name = row.name;
      }
      setD(next);
      setSaved(JSON.stringify(toPayload(next)));
      setState('ready');
    } catch (e) {
      setNotice({ tone: 'error', text: message(e, e?.message || 'This design could not be loaded.') });
      setState('error');
    }
  }, [itemUuid, designUuid, cardRef, wedding?.brand, wedding?.code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (wedding) return undefined;
    let live = true;
    api.post('/api/item-prices/setup', { itemUuid, ...(cardRef ? { card: cardRef } : {}) }, { cache: false })
      .then(({ data }) => live && setAddons(data?.result?.options || [])).catch(() => {});
    return () => { live = false; };
  }, [itemUuid, cardRef, wedding]);

  const dirty = saved !== null && JSON.stringify(toPayload(d)) !== saved;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const isWedding = Boolean(d.weddingCode);
  const problems = designProblems(d, { wedding: isWedding, cardPhotos: cardInfo?.cardPhotos || 0 });
  const set = (patch) => setD(prev => ({ ...prev, ...patch }));
  const setTemplate = (i, patch) => setD(prev => ({ ...prev, templates: prev.templates.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const setField = (ti, fi, patch) => setTemplate(ti, { fields: d.templates[ti].fields.map((f, j) => (j === fi ? { ...f, ...patch } : f)) });
  const uploadError = (text) => setNotice({ tone: 'error', text });

  function addField(ti, labelText) {
    const t = d.templates[ti];
    if (t.fields.length >= LIMITS.fields) return;
    const base = fieldKey(labelText) || 'field';
    let key = base;
    let n = 2;
    while (t.fields.some(f => f.key === key)) key = `${base}_${n++}`;
    const type = /photo|logo/i.test(labelText) ? 'photo' : /date/i.test(labelText) ? 'date' : /message|address/i.test(labelText) ? 'multiline' : 'text';
    setTemplate(ti, { fields: [...t.fields, { key, label: labelText || 'New box', type, sample: '', maxLength: 0 }] });
  }

  async function save() {
    setShowProblems(true);
    if (problems.length) { setNotice({ tone: 'error', text: 'Please fix the items listed below first.' }); return; }
    setBusy(true);
    setNotice(null);
    try {
      const payload = toPayload(d);
      const { data } = d.designUuid
        ? await api.put('/api/item-designs/' + encodeURIComponent(d.designUuid), { ...payload, expectedRevision: d.revision })
        : await api.post('/api/item-designs', { ...payload, itemUuid, ...(cardRef ? { cardRef } : { weddingBrand: d.weddingBrand, weddingCode: d.weddingCode }) });
      const next = fromView(data.result);
      setD(next);
      setSaved(JSON.stringify(toPayload(next)));
      setShowProblems(false);
      setNotice({ tone: 'ok', text: next.status === 'published' ? isWedding ? 'Saved.' : 'Saved. This design shows on sanjusk.in as its own product.' : 'Saved, but customers cannot see it yet. Choose Published to show it on sanjusk.in.' });
      if (!d.designUuid) onSaved?.(next);
    } catch (e) {
      setNotice({ tone: 'error', text: message(e, 'The design could not be saved.') });
    } finally { setBusy(false); }
  }

  async function openOriginal(index) {
    try {
      const { data } = await api.get(`/api/item-designs/${encodeURIComponent(d.designUuid)}/originals/${index}/link`);
      window.open(data.result.url, '_blank', 'noopener');
    } catch (e) { setNotice({ tone: 'error', text: message(e, 'The print file could not be opened.') }); }
  }

  function leave() {
    if (dirty && !window.confirm('Leave without saving your changes?')) return;
    onDone();
  }

  if (state === 'loading') return <p role="status" className="p-4 text-gray-600">Loading the design…</p>;
  if (state === 'error') {
    return (
      <div className="p-4">
        <p role="alert" className="mb-3 text-red-700">{notice?.text}</p>
        <button type="button" className={btn} onClick={onDone}>Back to designs</button>
      </div>
    );
  }

  const savedOriginals = new Set(saved ? JSON.parse(saved).originals.map(f => f.publicId) : []);
  const presetSet = isWedding ? FIELD_PRESETS.wedding : FIELD_PRESETS.general;

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button type="button" className="text-sm font-semibold text-violet-700 hover:underline" onClick={leave}>← Back to designs</button>
          <h2 className="text-2xl font-bold text-gray-900">{isWedding ? cardInfo?.title || d.name : (d.designUuid ? d.name || 'Design' : 'New design')}</h2>
          {isWedding && <p className="text-sm text-gray-500">Price, card code and the card&apos;s own {cardInfo?.cardPhotos || 0} photo{cardInfo?.cardPhotos === 1 ? '' : 's'} stay in the Wedding Card catalogue. Photos added here are shown after them.</p>}
        </div>
      </div>

      {notice && <div role={notice.tone === 'error' ? 'alert' : 'status'} className={'rounded-xl border p-3 text-sm ' + (notice.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800')}>{notice.text}</div>}
      {showProblems && problems.length > 0 && <ul className="list-disc rounded-xl bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900">{problems.map(p => <li key={p}>{p}</li>)}</ul>}

      <Section title="Details">
        <div className="grid gap-4 md:grid-cols-2">
          <label className={label}>Design name
            <input className={input} value={d.name} disabled={isWedding} maxLength={120} onChange={e => set({ name: e.target.value })} placeholder="e.g. Doctor Blue 12" />
          </label>
          <label className={label}>Design code (optional)
            <input className={input} value={d.code} disabled={isWedding} maxLength={40} onChange={e => set({ code: e.target.value })} placeholder="e.g. VC-012" />
          </label>
          <label className={label}>Show on sanjusk.in
            <select className={input} value={d.status} onChange={e => set({ status: e.target.value })}>
              {STATUSES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </label>
          <label className={label}>Tags (comma separated)
            <input className={input} value={Array.isArray(d.tags) ? d.tags.join(', ') : d.tags} onChange={e => set({ tags: e.target.value })} placeholder="e.g. red, floral, royal" />
          </label>
          <label className={label + ' md:col-span-2'}>Description (optional)
            <textarea className={input} rows={3} maxLength={2000} value={d.description} onChange={e => set({ description: e.target.value })} />
          </label>
        </div>
      </Section>

      {addons.length > 0 && <Section title="Add-ons for this design" hint="Untick an add-on this design cannot have. Prices are set once, in Add-on options.">
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-800">
          {addons.map(o => (
            <label key={o.optionUuid} className="flex items-center gap-2">
              <input type="checkbox" checked={!d.optionsOff.includes(o.optionUuid)}
                onChange={e => set({ optionsOff: e.target.checked ? d.optionsOff.filter(x => x !== o.optionUuid) : [...d.optionsOff, o.optionUuid] })} />{o.name}
            </label>
          ))}
        </div>
      </Section>}

      <Section title={`Display photos (${d.photos.length})`} hint="Original artwork, mock-ups and close-ups. The first photo is the cover on the website.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {d.photos.map((p, i) => (
            <div key={p.publicId || p.url} className="rounded-xl border border-gray-200 p-2">
              <img src={thumb(p.url)} alt={p.alt || ''} className="mb-2 aspect-square w-full rounded-lg bg-gray-50 object-contain" />
              {i === 0 && <span className="mb-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-800">Cover</span>}
              <select aria-label="Photo type" className={small + ' mb-1 w-full'} value={p.kind} onChange={e => set({ photos: d.photos.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)) })}>
                {PHOTO_KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
              <input aria-label="Photo description" className={small + ' mb-1 w-full'} placeholder="Short description" maxLength={160} value={p.alt || ''} onChange={e => set({ photos: d.photos.map((x, j) => (j === i ? { ...x, alt: e.target.value } : x)) })} />
              <div className="flex justify-between">
                <span className="space-x-2">
                  <button type="button" className={link} disabled={i === 0} onClick={() => set({ photos: move(d.photos, i, -1) })} aria-label="Move photo earlier">←</button>
                  <button type="button" className={link} disabled={i === d.photos.length - 1} onClick={() => set({ photos: move(d.photos, i, 1) })} aria-label="Move photo later">→</button>
                </span>
                <button type="button" className={danger} onClick={() => set({ photos: d.photos.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3">
          <DesignUpload purpose="photo" label="+ Upload photos" max={LIMITS.photos - d.photos.length} onError={uploadError}
            onUploaded={files => setD(prev => ({ ...prev, photos: [...prev.photos, ...files.map(f => ({ url: f.url, publicId: f.publicId, kind: prev.photos.length ? 'mockup' : 'original', alt: '' }))].slice(0, LIMITS.photos) }))} />
          <span className="ml-2 text-xs text-gray-500">JPEG, PNG or WebP, up to 8 MB each.</span>
        </div>
      </Section>

      <Section title={`Editable templates (${d.templates.length})`} hint="One template per layout the customer can edit in the print studio: front, back, inside, or another wording layout. Each has a background picture and the boxes the customer fills in.">
        <div className="space-y-4">
          {d.templates.map((t, ti) => (
            <div key={t.templateUuid || ti} className={'rounded-xl border p-4 ' + (t.active ? 'border-gray-200' : 'border-dashed border-gray-300 opacity-70')}>
              <div className="grid gap-3 md:grid-cols-4">
                <label className={label + ' md:col-span-2'}>Template name
                  <input className={input} value={t.name} maxLength={80} onChange={e => setTemplate(ti, { name: e.target.value })} />
                </label>
                <label className={label}>Side
                  <select className={input} value={t.side} onChange={e => setTemplate(ti, { side: e.target.value })}>
                    {SIDES.map(([v, s]) => <option key={v} value={v}>{s}</option>)}
                  </select>
                </label>
                <label className={label}>Size
                  <span className="mt-1 flex gap-1">
                    <input aria-label="Width" className={small + ' w-16'} inputMode="decimal" value={t.size.width} onChange={e => setTemplate(ti, { size: { ...t.size, width: e.target.value } })} placeholder="W" />
                    <input aria-label="Height" className={small + ' w-16'} inputMode="decimal" value={t.size.height} onChange={e => setTemplate(ti, { size: { ...t.size, height: e.target.value } })} placeholder="H" />
                    <select aria-label="Size unit" className={small} value={t.size.unit} onChange={e => setTemplate(ti, { size: { ...t.size, unit: e.target.value } })}>
                      {SIZE_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </span>
                </label>
              </div>

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {[['background', 'Background picture (artwork without the customer text)'], ['preview', 'Preview picture (optional, how it looks filled in)']].map(([k, title]) => (
                  <div key={k} className="rounded-lg bg-gray-50 p-3">
                    <p className="mb-2 text-sm font-medium text-gray-700">{title}</p>
                    {t[k].url && <img src={thumb(t[k].url)} alt="" className="mb-2 h-28 rounded object-contain" />}
                    <DesignUpload purpose="template" multiple={false} max={1} label={t[k].url ? 'Replace' : 'Upload'} onError={uploadError}
                      onUploaded={([f]) => setTemplate(ti, { [k]: { url: f.url, publicId: f.publicId, name: f.name, format: f.format } })} />
                  </div>
                ))}
              </div>

              <div className="mt-3">
                <p className="text-sm font-medium text-gray-700">Boxes the customer fills in ({t.fields.length})</p>
                <div className="mt-2 space-y-2">
                  {t.fields.map((f, fi) => (
                    <div key={f.key} className="flex flex-wrap items-center gap-2">
                      <input aria-label="Box label" className={small + ' w-40'} value={f.label} maxLength={60} onChange={e => setField(ti, fi, { label: e.target.value })} />
                      <select aria-label="Box type" className={small} value={f.type} onChange={e => setField(ti, fi, { type: e.target.value })}>
                        {FIELD_TYPES.map(([v, s]) => <option key={v} value={v}>{s}</option>)}
                      </select>
                      {f.type !== 'photo' && <input aria-label="Sample text" className={small + ' min-w-[140px] flex-1'} placeholder="Sample text" maxLength={300} value={f.sample} onChange={e => setField(ti, fi, { sample: e.target.value })} />}
                      <button type="button" className={danger} onClick={() => setTemplate(ti, { fields: t.fields.filter((_, j) => j !== fi) })}>Remove</button>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {presetSet.filter(p => !t.fields.some(f => f.label === p)).map(p => (
                    <button key={p} type="button" className="rounded-full border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-semibold text-violet-800 hover:bg-violet-100" onClick={() => addField(ti, p)}>+ {p}</button>
                  ))}
                  <button type="button" className="rounded-full border border-gray-300 px-2 py-1 text-xs font-semibold text-gray-700" onClick={() => addField(ti, 'New box')}>+ Other box</button>
                </div>
                <p className="mt-2 text-xs text-gray-500">Where each box sits on the picture is set in the print studio (next step). Boxes listed here are what the customer will be asked to fill in.</p>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="space-x-3">
                  <button type="button" className={link} disabled={ti === 0} onClick={() => set({ templates: move(d.templates, ti, -1) })}>Move up</button>
                  <button type="button" className={link} disabled={ti === d.templates.length - 1} onClick={() => set({ templates: move(d.templates, ti, 1) })}>Move down</button>
                </span>
                <span className="space-x-3">
                  <label className="text-sm"><input type="checkbox" className="mr-1" checked={t.active} onChange={e => setTemplate(ti, { active: e.target.checked })} />In use</label>
                  {!t.layout && <button type="button" className={danger} onClick={() => set({ templates: d.templates.filter((_, j) => j !== ti) })}>Remove</button>}
                </span>
              </div>
            </div>
          ))}
        </div>
        <button type="button" className={btn + ' mt-3'} disabled={d.templates.length >= LIMITS.templates} onClick={() => set({ templates: [...d.templates, emptyTemplate(d.templates.length + 1)] })}>+ Add template</button>
      </Section>

      <Section title={`Print files (${d.originals.length})`} hint="High-resolution files for production (PDF, TIFF, PNG, JPEG, SVG up to 25 MB). Private: only staff can open them, never the website.">
        <ul className="space-y-2">
          {d.originals.map((f, i) => (
            <li key={f.publicId} className="flex flex-wrap items-center gap-2">
              <input aria-label="File name" className={small + ' min-w-[180px] flex-1'} value={f.name} maxLength={160} onChange={e => set({ originals: d.originals.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <span className="text-xs uppercase text-gray-500">{f.format}</span>
              <button type="button" className={link} disabled={!d.designUuid || dirty || !savedOriginals.has(f.publicId)} title={dirty ? 'Save first' : ''} onClick={() => openOriginal(i)}>Open</button>
              <button type="button" className={danger} onClick={() => set({ originals: d.originals.filter((_, j) => j !== i) })}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="mt-3">
          <DesignUpload purpose="original" label="+ Upload print files" max={LIMITS.originals - d.originals.length} onError={uploadError}
            onUploaded={files => setD(prev => ({ ...prev, originals: [...prev.originals, ...files.map(f => ({ publicId: f.publicId, name: f.name, format: f.format, url: '' }))].slice(0, LIMITS.originals) }))} />
        </div>
      </Section>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-white/95 p-3 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <span className="text-sm text-gray-600">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
          <span className="space-x-2">
            <button type="button" className={btn} onClick={leave}>Close</button>
            <button type="button" disabled={busy || (!dirty && Boolean(d.designUuid))} onClick={save} className="rounded-xl bg-violet-700 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40">{busy ? 'Saving…' : 'Save design'}</button>
          </span>
        </div>
      </div>
    </div>
  );
}

DesignEditor.propTypes = {
  itemUuid: PropTypes.string.isRequired, designUuid: PropTypes.string,
  cardRef: PropTypes.string,
  wedding: PropTypes.shape({ brand: PropTypes.string, code: PropTypes.string }),
  onSaved: PropTypes.func, onDone: PropTypes.func.isRequired,
};
