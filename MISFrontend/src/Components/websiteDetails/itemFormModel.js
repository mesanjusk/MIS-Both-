// Website item form (sections A–F, the same as the sanjusk.in product form).
// Pure helpers, unit-tested. The server checks everything again
// (MISBackend/src/utils/itemWebForm.js).

export const PRODUCT_TYPES = [['physical', 'Physical (printed and delivered)'], ['digital', 'Digital (file delivered)'], ['hybrid', 'Hybrid (print and digital)']];
export const RENDERERS = [['print', 'Printing product (cards, signs, awards…)'], ['calendar', 'Calendar'], ['wedding-pdf', 'Wedding PDF'], ['einvite', 'E-Invite']];
export const DISPLAY_KINDS = [['thumbnail', 'Catalogue thumbnail'], ['photo', 'Real product photo'], ['mockup', 'Product mockup'], ['sample', 'Finished artwork sample']];
export const TEMPLATE_ROLES = [['blank', 'Blank artwork'], ['front', 'Front-side design'], ['back', 'Back-side design'], ['page', 'Design page'], ['png', 'Transparent PNG'], ['svg', 'SVG element'], ['background', 'Background image'], ['decorative', 'Decorative element'], ['logo', 'Logo'], ['layers', 'Layer definition / reference']];
export const UNITS = ['mm', 'cm', 'in'];
export const DIGITAL_FORMATS = [['pdf', 'PDF'], ['png', 'PNG'], ['jpg', 'JPG'], ['mp4', 'MP4 video']];
export const DELIVERY_METHODS = [['pickup', 'Pick up from shop'], ['courier', 'Courier'], ['whatsapp', 'WhatsApp'], ['digital', 'Digital download / link']];
export const STATUSES = [['draft', 'Draft (not on the website)'], ['published', 'Published (visible to customers)'], ['hidden', 'Hidden (kept, not shown)']];
export const BADGES = ['', 'NEW', 'POPULAR', 'HOT', 'HOT DEAL'];
// The form is split into tabs. Problems carry a section id; tabFor() maps it
// to the tab that holds that field.
export const TABS = [
  ['basic', 'Details'],
  ['pricing', 'Pricing'],
  ['display', 'Images'],
  ['template', 'Template images'],
  ['print', 'Size & print'],
  ['delivery', 'Files & delivery'],
  ['seo', 'SEO'],
  ['publish', 'Publish'],
];
const SECTION_TAB = { design: 'print', production: 'print', formats: 'delivery' };
export const tabFor = section => SECTION_TAB[section] || section;

export function emptyForm() {
  return {
    id: null, revision: 0, status: 'draft', editableMaster: true, hasProfile: false, groupName: '', priceSource: null,
    basic: { title: '', sku: '', description: '', category: '', subcategory: '', unit: 'Nos', productType: 'physical', renderer: 'print', size: '', material: '', customizationDetails: '', badge: '', price: '', gstPercent: '', quantityPricing: [], pricingType: null, ratePerSqft: undefined },
    displayMedia: { items: [], youtubeUrl: '', instagramUrl: '' },
    templateMedia: [],
    design: { unit: 'in', width: '', height: '', pages: 1 },
    production: { unit: 'mm', printWidth: '', printHeight: '', dpi: 300, bleed: 3, safeMargin: 5, paperSize: '', paperMaterial: '', duplex: 'single', digitalFormats: [], deliveryMethods: ['pickup', 'whatsapp'] },
    seo: { seoTitle: '', seoDescription: '', seoKeywords: '', slug: '', searchIndexable: true },
  };
}

const blank = v => (v === null || v === undefined ? '' : v);

/** Server view -> editable form state. */
export function fromView(view) {
  const f = emptyForm();
  return {
    ...f,
    id: view.itemUuid, revision: view.revision || 0, status: view.status || 'draft',
    editableMaster: Boolean(view.editableMaster), hasProfile: Boolean(view.hasProfile), groupName: view.groupName || '', priceSource: view.priceSource || null,
    basic: {
      ...f.basic, ...view.basic,
      price: blank(view.basic?.price), gstPercent: blank(view.basic?.gstPercent),
      quantityPricing: (view.basic?.quantityPricing ?? []).map(t => ({ minQty: blank(t.minQty), maxQty: blank(t.maxQty), price: blank(t.price) })),
    },
    displayMedia: { items: (view.displayMedia?.items ?? []).map(i => ({ ...i })), youtubeUrl: view.displayMedia?.youtubeUrl ?? '', instagramUrl: view.displayMedia?.instagramUrl ?? '' },
    templateMedia: (view.templateMedia ?? []).map(t => ({ ...t, page: t.page ?? 1 })),
    design: { ...f.design, ...view.design, width: blank(view.design?.width), height: blank(view.design?.height), pages: view.design?.pages ?? 1 },
    production: { ...f.production, ...view.production, printWidth: blank(view.production?.printWidth), printHeight: blank(view.production?.printHeight) },
    seo: { ...f.seo, ...view.seo },
  };
}

const num = v => (v === '' || v === null || v === undefined ? undefined : Number(v));

/** Form state -> request body for POST/PUT /api/website-items. */
export function toPayload(form, status = form.status) {
  const b = form.basic;
  return {
    ...(form.id ? { expectedRevision: form.revision } : {}),
    basic: {
      title: b.title, sku: b.sku, description: b.description, category: b.category, subcategory: b.subcategory, unit: b.unit,
      productType: b.productType, renderer: b.renderer, size: b.size, material: b.material,
      customizationDetails: b.customizationDetails, badge: b.badge, price: num(b.price) ?? '', gstPercent: num(b.gstPercent) ?? '',
      quantityPricing: b.quantityPricing
        .filter(t => String(t.minQty).trim() !== '' || String(t.price).trim() !== '')
        .map(t => ({ minQty: num(t.minQty), ...(num(t.maxQty) === undefined ? {} : { maxQty: num(t.maxQty) }), price: num(t.price) })),
    },
    displayMedia: {
      items: form.displayMedia.items.map(i => ({ url: i.url, publicId: i.publicId || '', kind: i.kind, alt: i.alt ?? '' })),
      youtubeUrl: form.displayMedia.youtubeUrl, instagramUrl: form.displayMedia.instagramUrl,
    },
    templateMedia: form.templateMedia.map(t => ({ url: t.url, publicId: t.publicId || '', name: t.name || '', role: t.role, ...(t.role === 'page' ? { page: Number(t.page) || 1 } : {}) })),
    design: { unit: form.design.unit, width: num(form.design.width) ?? null, height: num(form.design.height) ?? null, pages: Number(form.design.pages) || 1 },
    production: {
      ...form.production,
      printWidth: num(form.production.printWidth) ?? null, printHeight: num(form.production.printHeight) ?? null,
      dpi: Number(form.production.dpi), bleed: Number(form.production.bleed) || 0, safeMargin: Number(form.production.safeMargin) || 0,
    },
    seo: { ...form.seo },
    status,
  };
}

/** Problems shown next to the save buttons; the server has the final say. */
export function formProblems(form, { publishing = false } = {}) {
  const out = [];
  const b = form.basic;
  if (!b.title.trim()) out.push(['basic', 'Add the product name.']);
  if (!b.category) out.push(['basic', 'Choose a category.']);
  if (b.sku && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(b.sku.trim())) out.push(['basic', 'The product code may use letters, numbers, hyphens and underscores.']);
  if (form.editableMaster) {
    const tiers = b.quantityPricing.filter(t => String(t.minQty).trim() !== '' || String(t.price).trim() !== '');
    if (tiers.some(t => !(Number(t.minQty) >= 1) || !(Number(t.price) > 0))) out.push(['pricing', 'Each price slab needs a minimum quantity and a price.']);
    const sorted = [...tiers].sort((x, y) => Number(x.minQty) - Number(y.minQty));
    if (sorted.some((t, i) => i > 0 && (sorted[i - 1].maxQty === '' || Number(sorted[i - 1].maxQty) >= Number(t.minQty)))) out.push(['pricing', 'Price slabs must not overlap (give each slab except the last a maximum).']);
    if (b.gstPercent !== '' && !(Number(b.gstPercent) >= 0 && Number(b.gstPercent) <= 100)) out.push(['pricing', 'GST must be between 0 and 100 per cent.']);
  }
  if (form.displayMedia.items.filter(i => i.kind === 'thumbnail').length > 1) out.push(['display', 'Choose only one catalogue thumbnail.']);
  if (b.productType !== 'physical' && !form.production.digitalFormats.length) out.push(['formats', 'Choose a digital output format.']);
  if ((form.design.width === '') !== (form.design.height === '')) out.push(['design', 'Give both design width and height.']);
  if ((form.production.printWidth === '') !== (form.production.printHeight === '')) out.push(['production', 'Give both print width and height.']);
  if (form.seo.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.seo.slug)) out.push(['seo', 'The URL slug may use lowercase letters, numbers and single hyphens.']);
  if (publishing && form.editableMaster) {
    if (!b.description.trim()) out.push(['basic', 'Add a description before publishing.']);
    if (!form.displayMedia.items.length) out.push(['display', 'Add a product photo, mockup or sample before publishing (template images are never used as covers).']);
  }
  return out;
}

/** Which display items the storefront will show, in order (thumbnail, photos, mockups, samples). */
export function catalogueOrder(items) {
  const rank = { thumbnail: 0, photo: 1, mockup: 2, sample: 3 };
  return items.map((item, index) => ({ item, index }))
    .sort((a, b) => (rank[a.item.kind] ?? 9) - (rank[b.item.kind] ?? 9) || a.index - b.index).slice(0, 6).map(({ item }) => item);
}

/** Lowest unit price the storefront shows ("from ₹…"). */
export function fromPrice(form) {
  const tiers = form.basic.quantityPricing.map(t => Number(t.price)).filter(p => p > 0);
  if (tiers.length) return Math.min(...tiers);
  if (form.basic.pricingType === 'per_sqft') return Number(form.basic.ratePerSqft) || 0;
  return Number(form.basic.price) || 0;
}

export function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}

/**
 * Standard values for blank fields, so a new item starts complete and can be
 * corrected later. Only blank fields are filled; anything already typed is
 * kept. Name, category, price and GST are never filled: a blank price means
 * "Ask for price" on the website.
 *
 * @returns {{ form: object, filled: string[] }} the new form and the labels of
 *   the fields that were filled.
 */
export function withStandardValues(form, { categoryName = '' } = {}) {
  const filled = [];
  const isBlank = v => v === '' || v === null || v === undefined;
  const b = { ...form.basic };
  const d = { ...form.design };
  const p = { ...form.production };
  const seo = { ...form.seo };
  const digital = b.productType === 'digital';
  const title = b.title.trim();
  const fill = (target, key, value, labelText) => {
    if (isBlank(target[key]) || (Array.isArray(target[key]) && !target[key].length)) {
      target[key] = value;
      filled.push(labelText);
    }
  };

  if (title) {
    fill(b, 'description', digital
      ? `${title} by SK Digital, Gondia. A ready-to-share digital design with your names, dates and photos. Send your details on WhatsApp and get a preview before the final file.`
      : `${title} by SK Digital, Gondia. Printed on quality material with your own names, text and photos. Send your details on WhatsApp and get a design proof before printing.`, 'Description');
    fill(seo, 'seoKeywords', [title, categoryName && `${categoryName} Gondia`, digital ? 'digital invitation Gondia' : 'printing Gondia'].filter(Boolean).join(', '), 'SEO keywords');
  }
  fill(b, 'size', digital ? 'Mobile screen (9:16)' : 'A4 (210 × 297 mm)', 'Size');
  fill(b, 'material', digital ? 'Digital file (no printing)' : '300 GSM art card', 'Material');
  fill(b, 'customizationDetails', 'Names, dates, text, photos and colours can be changed.', 'Customisation details');

  if (isBlank(d.width) && isBlank(d.height)) {
    Object.assign(d, digital ? { unit: 'in', width: '4.5', height: '8' } : { unit: 'in', width: '8.27', height: '11.69' });
    filled.push('Design size');
  }
  fill(d, 'pages', 1, 'Pages');

  if (!digital && isBlank(p.printWidth) && isBlank(p.printHeight)) {
    Object.assign(p, { unit: 'mm', printWidth: '210', printHeight: '297' });
    filled.push('Print size');
  }
  fill(p, 'dpi', 300, 'DPI');
  fill(p, 'bleed', 3, 'Bleed');
  fill(p, 'safeMargin', 5, 'Safe margin');
  if (!digital) {
    fill(p, 'paperSize', 'A4', 'Paper size');
    fill(p, 'paperMaterial', '300 GSM art card', 'Paper / material');
  }
  if (b.productType !== 'physical') fill(p, 'digitalFormats', b.renderer === 'einvite' ? ['png', 'mp4'] : ['pdf', 'png'], 'Digital formats');
  fill(p, 'deliveryMethods', digital ? ['whatsapp', 'digital'] : ['pickup', 'whatsapp'], 'Delivery methods');

  let altFilled = false;
  const items = form.displayMedia.items.map(item => {
    if (!title || !isBlank(item.alt)) return item;
    altFilled = true;
    return { ...item, alt: title };
  });
  if (altFilled) filled.push('Image descriptions');

  return {
    form: { ...form, basic: b, design: d, production: p, seo, displayMedia: { ...form.displayMedia, items } },
    filled,
  };
}
