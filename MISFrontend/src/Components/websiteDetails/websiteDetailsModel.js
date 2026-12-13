// "Website details" for the normal MIS item screens (Add Item, Edit Item).
//
// A short, simple version of the Website Items form: photos, design templates,
// description, a few labels and "show on sanjusk.in". It saves through the same
// API and collection as the Website Items page (PUT /api/website-items/:uuid,
// collection item_web_profiles), so there is still only ONE item master: the
// MIS Items record. Pure helpers, unit-tested.

import { fromView, toPayload, withStandardValues } from '../../Pages/websiteItems/itemFormModel';

export const SHOW_OPTIONS = [
  ['published', 'Show on sanjusk.in'],
  ['hidden', 'Hide from sanjusk.in'],
  ['draft', 'Draft (not shown yet)'],
];
export const SIMPLE_TEMPLATE_ROLES = [
  ['blank', 'Blank artwork'], ['front', 'Front side'], ['back', 'Back side'], ['page', 'Page'],
  ['background', 'Background'], ['png', 'Transparent PNG'], ['svg', 'SVG element'], ['logo', 'Logo'],
];
export const BADGE_OPTIONS = ['', 'NEW', 'POPULAR', 'HOT', 'HOT DEAL'];
export const MAX_PHOTOS = 12;
export const MAX_TEMPLATES = 40;

/** Empty details for a brand new item. A new MIS item is shown on the site by default. */
export function emptyDetails(description = '') {
  return { status: 'published', description, photos: [], templates: [], badge: '', size: '', material: '' };
}

/** Server view (GET /api/website-items/:uuid) -> simple details. */
export function detailsFromView(view) {
  const f = fromView(view);
  return {
    status: f.status,
    description: f.basic.description || '',
    photos: f.displayMedia.items.map(i => ({ url: i.url, publicId: i.publicId || '', kind: i.kind || 'photo', alt: i.alt || '' })),
    templates: f.templateMedia.map(t => ({ url: t.url, publicId: t.publicId || '', name: t.name || '', role: t.role || 'blank', page: t.page || 1 })),
    badge: f.basic.badge || '',
    size: f.basic.size || '',
    material: f.basic.material || '',
  };
}

/** Put the main photo first and make sure exactly one photo is the main (thumbnail) one. */
export function normalisePhotos(photos) {
  const list = photos.slice(0, MAX_PHOTOS).map(p => ({ ...p }));
  if (!list.length) return list;
  let main = list.findIndex(p => p.kind === 'thumbnail');
  if (main < 0) main = 0;
  const [first] = list.splice(main, 1);
  return [{ ...first, kind: 'thumbnail' }, ...list.map(p => (p.kind === 'thumbnail' ? { ...p, kind: 'photo' } : p))];
}

export function addPhotos(photos, uploaded) {
  return normalisePhotos([...photos, ...uploaded.map(a => ({ url: a.url, publicId: a.publicId || '', kind: 'photo', alt: '' }))]);
}

export function makeMainPhoto(photos, index) {
  return normalisePhotos(photos.map((p, i) => ({ ...p, kind: i === index ? 'thumbnail' : (p.kind === 'thumbnail' ? 'photo' : p.kind) })));
}

export function removeAt(list, index) {
  return list.filter((_, i) => i !== index);
}

export function addTemplates(templates, uploaded) {
  const out = [...templates];
  for (const a of uploaded) {
    const svg = /\.svg($|\?)/i.test(a.url || '') || a.format === 'svg';
    const role = svg ? 'svg' : a.format === 'png' ? 'png' : (out.length ? 'page' : 'blank');
    out.push({ url: a.url, publicId: a.publicId || '', name: a.name || '', role, page: out.filter(t => t.role === 'page').length + 1 });
  }
  return out.slice(0, MAX_TEMPLATES);
}

/**
 * Merge simple details into the full server view and build the PUT body.
 * Everything the simple panel does not show (SEO, print size, pricing…) is
 * kept as it is; blank fields get the same standard values as the Website
 * Items page.
 */
export function buildPayload(view, details) {
  const loaded = fromView(view);
  const merged = {
    ...loaded,
    basic: { ...loaded.basic, description: details.description.trim(), badge: details.badge, size: details.size.trim(), material: details.material.trim() },
    displayMedia: { ...loaded.displayMedia, items: normalisePhotos(details.photos) },
    templateMedia: details.templates.map(t => ({ ...t })),
  };
  const { form } = withStandardValues(merged, { categoryName: loaded.groupName });
  return toPayload(form, details.status);
}

/** Short summary for the button, e.g. "3 photos · 2 templates · shown". */
export function summary(details) {
  if (!details) return '';
  const parts = [];
  if (details.photos.length) parts.push(`${details.photos.length} photo${details.photos.length === 1 ? '' : 's'}`);
  if (details.templates.length) parts.push(`${details.templates.length} template${details.templates.length === 1 ? '' : 's'}`);
  parts.push({ published: 'shown on website', hidden: 'hidden from website', draft: 'draft' }[details.status] || 'draft');
  return parts.join(' · ');
}
