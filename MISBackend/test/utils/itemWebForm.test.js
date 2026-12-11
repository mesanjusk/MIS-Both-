const { normalizeItemWebForm, slugify } = require('../../src/utils/itemWebForm');

const base = (patch = {}) => ({
  basic: { title: 'Visiting Card', category: 'g-1', subcategory: '', price: '', quantityPricing: [], ...patch.basic },
  displayMedia: { items: [], ...patch.displayMedia },
  templateMedia: patch.templateMedia || [],
  design: patch.design || {},
  production: patch.production || {},
  seo: patch.seo || {},
  status: patch.status,
});

describe('normalizeItemWebForm', () => {
  test('a name and category are enough for a draft; slug comes from the name', () => {
    const out = normalizeItemWebForm(base());
    expect(out.errors).toEqual([]);
    expect(out.item).toEqual({ name: 'Visiting Card', groupUuid: 'g-1', unit: 'Nos' });
    expect(out.price).toBeNull();
    expect(out.profile.status).toBe('draft');
    expect(out.profile.seo.slug).toBe('visiting-card');
  });

  test('subcategory wins over category as the item group', () => {
    expect(normalizeItemWebForm(base({ basic: { subcategory: 'g-2' } })).item.groupUuid).toBe('g-2');
  });

  test('requires name and category', () => {
    const out = normalizeItemWebForm({ basic: {} });
    expect(out.errors.map((e) => e[1])).toEqual(expect.arrayContaining(['Add the product name.', 'Choose a category.']));
  });

  test('base price becomes a per-piece rate card', () => {
    const out = normalizeItemWebForm(base({ basic: { price: '2.5', gstPercent: '18' } }));
    expect(out.price).toMatchObject({ pricingType: 'per_piece', ratePerPiece: 2.5, gstPercent: 18, saleRate: 2.5, slabs: [] });
  });

  test('quantity slabs become a slab rate card, sorted', () => {
    const out = normalizeItemWebForm(base({ basic: { quantityPricing: [
      { minQty: '500', maxQty: '', price: '1.5' }, { minQty: '100', maxQty: '499', price: '2' },
    ] } }));
    expect(out.errors).toEqual([]);
    expect(out.price.pricingType).toBe('slab');
    expect(out.price.slabs).toEqual([
      { minQty: 100, maxQty: 499, ratePerPiece: 2, flatPrice: 0 },
      { minQty: 500, maxQty: 0, ratePerPiece: 1.5, flatPrice: 0 },
    ]);
    expect(out.price.saleRate).toBe(1.5);
  });

  test('refuses overlapping slabs', () => {
    const out = normalizeItemWebForm(base({ basic: { quantityPricing: [
      { minQty: '100', maxQty: '', price: '2' }, { minQty: '500', maxQty: '', price: '1' },
    ] } }));
    expect(out.errors[0][0]).toBe('basic');
  });

  test('publishing needs a description and a photo', () => {
    const out = normalizeItemWebForm(base({ status: 'published' }));
    expect(out.errors.map((e) => e[0])).toEqual(['basic', 'display']);
    const ok = normalizeItemWebForm(base({ status: 'published', basic: { description: 'Nice' },
      displayMedia: { items: [{ url: 'https://res.cloudinary.com/x/image/upload/a.jpg', kind: 'thumbnail' }] } }));
    expect(ok.errors).toEqual([]);
  });

  test('only https images and known links are accepted', () => {
    const out = normalizeItemWebForm(base({ displayMedia: {
      items: [{ url: 'javascript:alert(1)' }], youtubeUrl: 'https://evil.example/x', instagramUrl: 'https://www.instagram.com/p/1',
    } }));
    expect(out.errors.map((e) => e[0])).toEqual(['display', 'display']);
    expect(out.profile.instagramUrl).toBe('https://www.instagram.com/p/1');
  });

  test('digital products need an output format', () => {
    expect(normalizeItemWebForm(base({ basic: { productType: 'digital' } })).errors[0][0]).toBe('production');
  });

  test('slugify', () => {
    expect(slugify('Café & Bar Card!')).toBe('cafe-and-bar-card');
  });
});
