// Checks and cleans what the Designs screen sends before it is saved to
// item_designs. Pure functions, no database access.

const { v4: uuid } = require("uuid");

const STATUSES = ["draft", "published", "hidden"];
const PHOTO_KINDS = ["original", "mockup", "closeup", "photo"];
const SIDES = ["single", "front", "back", "inside", "page", "other"];
const FIELD_TYPES = ["text", "multiline", "date", "photo"];
const SIZE_UNITS = ["mm", "cm", "in"];
const LIMITS = Object.freeze({ photos: 20, templates: 12, fields: 30, originals: 10, tags: 15 });

const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const longText = (v, max) => String(v ?? "").replace(/\r\n/g, "\n").slice(0, max);
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
const isHttps = (url) => /^https:\/\/[^\s<>"']+$/.test(url);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (v, max) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n * 100) / 100 : NaN;
};
const fieldKey = (v) => text(v, 40).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

function cleanFile(f, errors, where) {
  if (!f || typeof f !== "object") return { url: "", publicId: "", name: "", format: "" };
  const url = text(f.url, 500);
  if (url && !isHttps(url)) errors.push([where, `${where}: file link must start with https://`]);
  return { url, publicId: text(f.publicId, 300), name: text(f.name, 160), format: text(f.format, 20) };
}

function cleanLayout(layout, errors) {
  if (layout == null || layout === "") return null;
  if (typeof layout !== "object" || Array.isArray(layout)) {
    errors.push(["templates", "Template layout must be an object."]);
    return null;
  }
  const json = JSON.stringify(layout);
  if (json.length > 50000) {
    errors.push(["templates", "Template layout is too large."]);
    return null;
  }
  return JSON.parse(json);
}

/**
 * normalizeDesignForm(body) -> { errors: [[section, message]], design }
 * design holds only the fields staff may edit; ids, item link and revision
 * are set by the route.
 */
function normalizeDesignForm(body = {}) {
  const errors = [];
  const b = body && typeof body === "object" ? body : {};

  const design = {
    name: text(b.name, 120),
    code: text(b.code, 40),
    description: longText(b.description, 2000),
    status: oneOf(b.status, STATUSES, "draft"),
    sortOrder: Number.isSafeInteger(Number(b.sortOrder)) ? Math.max(-100000, Math.min(100000, Number(b.sortOrder))) : 0,
    tags: [...new Set((Array.isArray(b.tags) ? b.tags : String(b.tags || "").split(","))
      .map((t) => text(t, 30)).filter(Boolean))].slice(0, LIMITS.tags),
    optionsOff: [...new Set((Array.isArray(b.optionsOff) ? b.optionsOff : []).map(String).filter((id) => UUID.test(id)))].slice(0, 200),
  };

  const photos = Array.isArray(b.photos) ? b.photos : [];
  if (photos.length > LIMITS.photos) errors.push(["photos", `At most ${LIMITS.photos} photos per design.`]);
  design.photos = photos.slice(0, LIMITS.photos).map((p) => ({
    url: text(p?.url, 500), publicId: text(p?.publicId, 300),
    kind: oneOf(p?.kind, PHOTO_KINDS, "photo"), alt: text(p?.alt, 160),
  })).filter((p) => p.url);
  if (design.photos.some((p) => !isHttps(p.url))) errors.push(["photos", "Photo links must start with https://"]);

  const templates = Array.isArray(b.templates) ? b.templates : [];
  if (templates.length > LIMITS.templates) errors.push(["templates", `At most ${LIMITS.templates} templates per design.`]);
  const seenTemplates = new Set();
  design.templates = templates.slice(0, LIMITS.templates).map((t, i) => {
    const n = i + 1;
    const name = text(t?.name, 80);
    if (!name) errors.push(["templates", `Template ${n} needs a name.`]);
    let templateUuid = text(t?.templateUuid, 40);
    if (!UUID.test(templateUuid) || seenTemplates.has(templateUuid)) templateUuid = uuid();
    seenTemplates.add(templateUuid);
    const width = num(t?.size?.width, 5000);
    const height = num(t?.size?.height, 5000);
    if (Number.isNaN(width) || Number.isNaN(height)) errors.push(["templates", `Template ${n}: size must be a positive number.`]);
    const fields = Array.isArray(t?.fields) ? t.fields : [];
    if (fields.length > LIMITS.fields) errors.push(["templates", `Template ${n}: at most ${LIMITS.fields} editable boxes.`]);
    const keys = new Set();
    const cleanFields = fields.slice(0, LIMITS.fields).map((f) => {
      const label = text(f?.label, 60);
      let key = fieldKey(f?.key || label);
      if (!label || !key) return null;
      while (keys.has(key)) key = `${key}_2`.slice(0, 40);
      keys.add(key);
      const maxLength = Number(f?.maxLength);
      return {
        key, label, type: oneOf(f?.type, FIELD_TYPES, "text"), sample: longText(f?.sample, 300),
        maxLength: Number.isSafeInteger(maxLength) && maxLength > 0 && maxLength <= 2000 ? maxLength : 0,
      };
    }).filter(Boolean);
    const background = cleanFile(t?.background, errors, `Template ${n} background`);
    const preview = cleanFile(t?.preview, errors, `Template ${n} preview`);
    if (design.status === "published" && t?.active !== false && !background.url) {
      errors.push(["templates", `Template ${n} needs a background picture before the design is published.`]);
    }
    return {
      templateUuid, name, side: oneOf(t?.side, SIDES, "single"),
      size: { unit: oneOf(t?.size?.unit, SIZE_UNITS, "in"), width: Number.isNaN(width) ? null : width, height: Number.isNaN(height) ? null : height },
      background, preview, fields: cleanFields, layout: cleanLayout(t?.layout, errors), active: t?.active !== false,
    };
  });

  const originals = Array.isArray(b.originals) ? b.originals : [];
  if (originals.length > LIMITS.originals) errors.push(["originals", `At most ${LIMITS.originals} print files per design.`]);
  design.originals = originals.slice(0, LIMITS.originals)
    .map((f, i) => cleanFile(f, errors, `Print file ${i + 1}`))
    .filter((f) => f.publicId);

  return { errors, design };
}

module.exports = { normalizeDesignForm, STATUSES, PHOTO_KINDS, SIDES, FIELD_TYPES, LIMITS };
