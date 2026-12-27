import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../apiClient.js';
import { MAX_FILES, fillNames, groupPhotos, joinWithPrevious, splitGroup } from './manyDesignsModel';

// Add many designs of one product in one go: choose the photos, check which
// photos belong together and what each design is called, then save.

const btn = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-40';
const primary = 'rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800 disabled:opacity-40';
const link = 'text-sm font-semibold text-violet-700 hover:underline disabled:opacity-40';
const small = (url) => (url.includes('/image/upload/') ? url.replace('/image/upload/', '/image/upload/c_limit,w_240,h_240,f_auto,q_auto/') : url);
const message = (e, fallback) => e?.response?.data?.message || fallback;
let counter = 0;

export default function ManyDesigns({ itemUuid, cardRef = '', cardPhotos, itemTitle, existing, onDone }) {
  const [photos, setPhotos] = useState([]);
  const [mode, setMode] = useState('each');
  const [groups, setGroups] = useState([]);
  const [publish, setPublish] = useState(true);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [itemPhotos, setItemPhotos] = useState([]);
  const input = useRef(null);
  const previews = useRef([]);
  const saved = useRef(0);

  // Photos already on the item's own website page, often one for each design.
  useEffect(() => {
    let live = true;
    const made = previews.current;
    if (cardRef) setItemPhotos(cardPhotos || []);
    else api.get('/api/website-items/' + encodeURIComponent(itemUuid))
      .then(({ data }) => live && setItemPhotos(data.result?.displayMedia?.items || []))
      .catch(() => {});
    return () => { live = false; made.forEach((url) => URL.revokeObjectURL(url)); };
  }, [itemUuid, cardRef, cardPhotos]);

  useEffect(() => {
    if (!groups.length || progress) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [groups.length, progress]);

  const taken = existing.map((d) => d.name);
  const arrange = (list, how) => { setPhotos(list); setMode(how); setGroups(fillNames(groupPhotos(list, how), taken)); };
  const addFiles = (files) => {
    const list = [...files].filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    const room = MAX_FILES - photos.length;
    setError(list.length < files.length ? 'Some files were left out. Use JPEG, PNG or WebP photos.' : list.length > room ? `Only ${MAX_FILES} photos can be added in one go. Save these first, then add the rest.` : '');
    const added = list.slice(0, room).map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return { key: 'n' + (counter += 1), name: file.name, preview, file };
    });
    if (input.current) input.current.value = '';
    if (added.length) arrange([...photos, ...added], mode);
  };
  const useItemPhotos = () => arrange([...photos, ...itemPhotos.filter((p) => !photos.some((x) => x.saved?.url === p.url))
    .map((p) => ({ key: 'i' + (counter += 1), name: p.alt || '', preview: small(p.url), saved: { url: p.url, publicId: p.publicId || '', alt: p.alt || '' } }))], mode);
  const rename = (index, name) => setGroups((list) => list.map((g, i) => (i === index ? { ...g, name } : g)));
  const removePhoto = (key) => {
    setPhotos((list) => list.filter((p) => p.key !== key));
    setGroups((list) => list.map((g) => ({ ...g, photos: g.photos.filter((p) => p.key !== key) })).filter((g) => g.photos.length));
  };

  async function save() {
    setError('');
    const todo = fillNames(groups, taken);
    let left = [...todo];
    const start = Math.max(-1, ...existing.map((d) => Number(d.sortOrder) || 0)) + 1;
    try {
      for (const group of todo) {
        const files = [];
        for (const p of group.photos) {
          setProgress(`Saving design ${todo.length - left.length + 1} of ${todo.length}${group.photos.length > 1 ? `, photo ${files.length + 1} of ${group.photos.length}` : ''}…`);
          if (!p.saved) {
            const body = new FormData();
            body.append('file', p.file);
            const { data } = await api.post('/api/item-designs/uploads?purpose=photo', body);
            // Kept, so trying again after an error does not upload it twice.
            p.saved = { url: data.result.url, publicId: data.result.publicId, alt: '' };
          }
          files.push({ ...p.saved, kind: files.length ? 'mockup' : 'original' });
        }
        await api.post('/api/item-designs', { itemUuid, ...(cardRef ? { cardRef } : {}), name: group.name, status: publish ? 'published' : 'draft', sortOrder: start + saved.current, photos: files });
        saved.current += 1;
        left = left.filter((g) => g !== group);
        setGroups(left);
      }
      setGroups([]);
      onDone(saved.current);
    } catch (e) {
      setError(`${message(e, 'A design could not be saved. Check your connection and try again.')}${saved.current ? ` ${saved.current} design${saved.current === 1 ? ' is' : 's are'} saved; the rest are still here.` : ''}`);
    } finally { setProgress(''); }
  }

  const leave = () => { if (!groups.length || window.confirm('Leave without saving these designs?')) onDone(saved.current); };
  const unnamed = groups.some((g) => !g.name.trim());
  return (
    <div className="space-y-4 p-3 pb-24">
      <div>
        <button type="button" className={link} onClick={leave} disabled={Boolean(progress)}>← Back to designs</button>
        <h2 className="text-lg font-bold text-gray-900">Add many designs to {itemTitle}</h2>
        <p className="text-sm text-gray-500">Choose all the photos together. Each photo becomes its own design, or put several photos into one design. Every design is a separate product on sanjusk.in.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label="Photos" onChange={(e) => addFiles(e.target.files)} />
        <button type="button" className={groups.length ? btn : primary} disabled={Boolean(progress)} onClick={() => input.current?.click()}>{groups.length ? '+ More photos' : 'Choose photos'}</button>
        {itemPhotos.length > 0 && <button type="button" className={btn} disabled={Boolean(progress)} onClick={useItemPhotos}>Use the {itemPhotos.length} photo{itemPhotos.length === 1 ? '' : 's'} already on this product</button>}
      </div>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      {groups.length > 0 && <>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-800" disabled={Boolean(progress)}>
          <legend className="sr-only">How photos become designs</legend>
          {[['each', 'Each photo is one design'], ['family', 'Photos with the same file name are one design (Blue 1, Blue 2)']].map(([k, t]) => (
            <label key={k} className="flex items-center gap-2"><input type="radio" name="grouping" checked={mode === k} onChange={() => arrange(photos, k)} />{t}</label>
          ))}
        </fieldset>
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((g, i) => (
            <li key={g.key} className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
              <div className="mb-2 flex flex-wrap gap-2">
                {g.photos.map((p) => (
                  <span key={p.key} className="relative">
                    <img src={p.preview} alt="" className="h-20 w-20 rounded-lg bg-gray-50 object-cover" />
                    <button type="button" aria-label="Remove photo" disabled={Boolean(progress)} onClick={() => removePhoto(p.key)} className="absolute -right-2 -top-2 h-6 w-6 rounded-full border border-gray-300 bg-white text-sm font-bold leading-none text-gray-700">×</button>
                  </span>
                ))}
              </div>
              <input aria-label={`Name of design ${i + 1}`} className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" maxLength={120} value={g.name} disabled={Boolean(progress)} onChange={(e) => rename(i, e.target.value)} />
              <div className="mt-2 flex flex-wrap gap-3">
                {i > 0 && <button type="button" className={link} disabled={Boolean(progress)} onClick={() => setGroups((list) => joinWithPrevious(list, i))}>Add to the design before</button>}
                {g.photos.length > 1 && <button type="button" className={link} disabled={Boolean(progress)} onClick={() => setGroups((list) => fillNames(splitGroup(list, i), taken))}>Split into {g.photos.length} designs</button>}
              </div>
            </li>
          ))}
        </ol>
        <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-gray-200 bg-white py-3">
          <button type="button" className={primary} disabled={Boolean(progress) || unnamed} onClick={save}>{progress || `Save ${groups.length} design${groups.length === 1 ? '' : 's'}`}</button>
          <label className="flex items-center gap-2 text-sm text-gray-800"><input type="checkbox" checked={publish} disabled={Boolean(progress)} onChange={(e) => setPublish(e.target.checked)} />Show on sanjusk.in now</label>
          {unnamed && <span className="text-sm text-amber-800">Give every design a name.</span>}
        </div>
      </>}
    </div>
  );
}

ManyDesigns.propTypes = {
  itemUuid: PropTypes.string.isRequired, cardRef: PropTypes.string, cardPhotos: PropTypes.arrayOf(PropTypes.shape({ url: PropTypes.string })), itemTitle: PropTypes.string.isRequired,
  existing: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, sortOrder: PropTypes.number })).isRequired, onDone: PropTypes.func.isRequired,
};
