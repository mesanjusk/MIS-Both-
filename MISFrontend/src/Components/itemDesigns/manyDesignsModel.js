// "Add many designs": turns a pile of photos into designs, before anything is
// saved. A photo is { key, name (file name), preview, file } for a new file,
// or { key, name, preview, saved: { url, publicId, alt } } for one MIS has.

import { LIMITS } from './designModel';

export const MAX_FILES = 100;

const withoutExtension = (name) => String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\s]+/g, ' ').trim();
// Names phones and cameras give say nothing about the design.
const MEANINGLESS = /^(img|dsc|pxl|image|photo|picture|screenshot|whatsapp image|untitled|scan|new project)?(?:[\s\-_().\d]|at|am|pm|copy)*$/i;

/** A design name from a file name, or '' when the file name says nothing. */
export function nameFromFile(name) {
  const text = withoutExtension(name);
  return MEANINGLESS.test(text) ? '' : text.slice(0, 120);
}

/** "Doctor Blue 1", "Doctor Blue (2)" and "Doctor Blue-3" are photos of "Doctor Blue"; "VC-012" is a code. */
export function familyOf(name) {
  const text = nameFromFile(name);
  return text.replace(/(?:[\s\-_]+[1-9]|\s*\(\d{1,2}\))$/, '').trim() || text;
}

/** mode 'each': one design per photo. 'family': files with the same name are one design. */
export function groupPhotos(photos, mode = 'each') {
  if (mode !== 'family') return photos.map((p) => ({ key: p.key, name: nameFromFile(p.name), photos: [p] }));
  const groups = [];
  const byName = new Map();
  for (const p of photos) {
    const name = familyOf(p.name);
    const id = name.toLowerCase();
    const known = id && byName.get(id);
    if (known && known.photos.length < LIMITS.photos) { known.photos.push(p); continue; }
    const group = { key: p.key, name, photos: [p] };
    groups.push(group);
    if (id) byName.set(id, group);
  }
  return groups;
}

/** Give every design a name nobody uses yet: "Design 7", "Doctor Blue 2". */
export function fillNames(groups, taken = []) {
  const used = new Set(taken.map((n) => String(n || '').trim().toLowerCase()));
  let next = taken.length + 1;
  return groups.map((g) => {
    let name = g.name.trim();
    if (!name) { do { name = `Design ${next}`; next += 1; } while (used.has(name.toLowerCase())); }
    const base = name;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 115)} ${n}`;
    used.add(name.toLowerCase());
    return { ...g, name };
  });
}

/** Put this design's photos into the one before it. */
export function joinWithPrevious(groups, index) {
  if (index < 1) return groups;
  const into = groups[index - 1];
  if (into.photos.length + groups[index].photos.length > LIMITS.photos) return groups;
  return groups.flatMap((g, i) => (i === index ? [] : i === index - 1 ? [{ ...into, photos: [...into.photos, ...groups[index].photos] }] : [g]));
}

/** Take the photos of one design apart again. */
export const splitGroup = (groups, index) => groups.flatMap((g, i) => (i === index
  ? g.photos.map((p, n) => ({ key: p.key, name: n ? '' : g.name, photos: [p] })) : [g]));
