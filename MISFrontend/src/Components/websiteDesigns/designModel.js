// Designs screen: pure helpers, unit-tested. The server checks everything
// again (MISBackend/src/utils/itemDesignForm.js).

export const STATUSES = [['draft', 'Draft (not on the website)'], ['published', 'Published (visible to customers)'], ['hidden', 'Hidden (kept, not shown)']];
export const PHOTO_KINDS = [['original', 'Original artwork'], ['mockup', 'Mock-up'], ['closeup', 'Close-up'], ['photo', 'Real photo']];
export const SIDES = [['single', 'Single side'], ['front', 'Front'], ['back', 'Back'], ['inside', 'Inside'], ['page', 'Page'], ['other', 'Other']];
export const FIELD_TYPES = [['text', 'Short text'], ['multiline', 'Several lines'], ['date', 'Date'], ['photo', 'Customer photo']];
export const SIZE_UNITS = ['in', 'mm', 'cm'];
export const LIMITS = { photos: 20, templates: 12, fields: 30, originals: 10 };

// Common boxes staff can add with one click.
export const FIELD_PRESETS = {
  wedding: ['Bride name', 'Groom name', 'Wedding date', 'Venue', 'Family names', 'Invitation message'],
  visiting: ['Name', 'Designation', 'Phone', 'Email', 'Address', 'Logo'],
  general: ['Title', 'Name', 'Phone', 'Address', 'Message', 'Photo'],
};

const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : '');

export function emptyTemplate(n = 1) {
  return {
    templateUuid: newId(), name: n === 1 ? 'Front' : `Template ${n}`, side: n === 1 ? 'front' : 'single',
    size: { unit: 'in', width: '', height: '' }, background: { url: '', publicId: '', name: '' },
    preview: { url: '', publicId: '', name: '' }, fields: [], layout: null, active: true,
  };
}

export function emptyDesign(extra = {}) {
  return {
    designUuid: '', itemUuid: '', weddingBrand: '', weddingCode: '', cardRef: '', name: '', code: '', description: '', tags: [], optionsOff: [],
    status: 'draft', sortOrder: 0, revision: 0, photos: [], templates: [], originals: [], ...extra,
  };
}

export const fromView = (v) => emptyDesign({
  ...v,
  templates: (v.templates || []).map((t) => ({
    ...emptyTemplate(), ...t,
    size: { unit: t.size?.unit || 'in', width: t.size?.width ?? '', height: t.size?.height ?? '' },
    background: { url: '', publicId: '', name: '', ...(t.background || {}) },
    preview: { url: '', publicId: '', name: '', ...(t.preview || {}) },
  })),
});

export function toPayload(d) {
  return {
    name: d.name.trim(), code: d.code.trim(), description: d.description, status: d.status, sortOrder: Number(d.sortOrder) || 0,
    tags: (Array.isArray(d.tags) ? d.tags : String(d.tags || '').split(',')).map((t) => t.trim()).filter(Boolean),
    optionsOff: d.optionsOff || [],
    photos: d.photos.map(({ url, publicId, kind, alt }) => ({ url, publicId, kind, alt })),
    templates: d.templates.map((t) => ({
      templateUuid: t.templateUuid, name: t.name.trim(), side: t.side,
      size: { unit: t.size.unit, width: t.size.width === '' ? null : Number(t.size.width), height: t.size.height === '' ? null : Number(t.size.height) },
      background: t.background, preview: t.preview, fields: t.fields, layout: t.layout, active: t.active,
    })),
    originals: d.originals.map(({ publicId, name, format, url }) => ({ publicId, name, format, url: url || '' })),
  };
}

// Problems shown before saving. wedding: the card's own photo count.
export function designProblems(d, { wedding = false, cardPhotos = 0 } = {}) {
  const out = [];
  if (!wedding && !d.name.trim()) out.push('Give the design a name.');
  if (d.status === 'published' && !d.photos.length && !(wedding && cardPhotos)) out.push('Add at least one photo before publishing.');
  d.templates.forEach((t, i) => {
    if (!t.name.trim()) out.push(`Template ${i + 1} needs a name.`);
    if (d.status === 'published' && t.active && !t.background.url) out.push(`Template ${i + 1} needs a background picture before publishing.`);
    for (const v of [t.size.width, t.size.height]) {
      if (v !== '' && !(Number(v) > 0)) { out.push(`Template ${i + 1}: size must be a positive number.`); break; }
    }
  });
  if (d.photos.length > LIMITS.photos) out.push(`At most ${LIMITS.photos} photos.`);
  if (d.templates.length > LIMITS.templates) out.push(`At most ${LIMITS.templates} templates.`);
  return out;
}

export function move(list, index, by) {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export const fieldKey = (label) => String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
