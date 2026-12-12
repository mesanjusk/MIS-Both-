import { describe, expect, test } from 'vitest';
import { TABS, catalogueOrder, emptyForm, formProblems, fromPrice, fromView, slugify, tabFor, toPayload, withStandardValues } from './itemFormModel';

describe('website item form model', () => {
  test('new form needs a name and a category', () => {
    expect(formProblems(emptyForm()).map(p => p[1])).toEqual(['Add the product name.', 'Choose a category.']);
  });

  test('payload round-trips through the server view', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'Card', category: 'g1', price: '2.5', gstPercent: '18' };
    const body = toPayload(f);
    expect(body.basic).toMatchObject({ title: 'Card', category: 'g1', price: 2.5, gstPercent: 18, quantityPricing: [] });
    expect(body.expectedRevision).toBeUndefined();
    const view = { itemUuid: 'u1', revision: 2, status: 'published', editableMaster: true, basic: { ...body.basic, price: 2.5 }, displayMedia: body.displayMedia, templateMedia: [], design: body.design, production: body.production, seo: body.seo };
    const back = fromView(view);
    expect(back.id).toBe('u1');
    expect(toPayload(back).expectedRevision).toBe(2);
  });

  test('existing MIS items skip price and publishing checks', () => {
    const f = { ...emptyForm(), editableMaster: false };
    f.basic = { ...f.basic, title: 'Banner', category: 'g1', quantityPricing: [{ minQty: '', maxQty: '', price: '5' }] };
    expect(formProblems(f, { publishing: true })).toEqual([]);
  });

  test('new items need a photo and description to publish', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'Card', category: 'g1' };
    expect(formProblems(f, { publishing: true }).map(p => p[0])).toEqual(['basic', 'display']);
  });

  test('thumbnail first, then photos', () => {
    const order = catalogueOrder([{ url: 'a', kind: 'photo' }, { url: 'b', kind: 'thumbnail' }]);
    expect(order.map(i => i.url)).toEqual(['b', 'a']);
  });

  test('from price uses the lowest slab', () => {
    const f = emptyForm();
    f.basic.quantityPricing = [{ minQty: 100, maxQty: 499, price: '2' }, { minQty: 500, maxQty: '', price: '1.5' }];
    expect(fromPrice(f)).toBe(1.5);
    expect(slugify('Café & Card')).toBe('cafe-and-card');
  });
});

describe('standard values and tabs', () => {
  test('fills blank fields only, never name, category or price', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'Wedding Card', category: 'g1', material: 'Kraft paper' };
    const { form, filled } = withStandardValues(f, { categoryName: 'Cards' });
    expect(form.basic.material).toBe('Kraft paper');
    expect(form.basic.description).toMatch(/^Wedding Card by SK Digital, Gondia\./);
    expect(form.basic.size).toBe('A4 (210 × 297 mm)');
    expect(form.basic.price).toBe('');
    expect(form.basic.gstPercent).toBe('');
    expect(form.seo.seoKeywords).toBe('Wedding Card, Cards Gondia, printing Gondia');
    expect(form.production).toMatchObject({ printWidth: '210', printHeight: '297', paperSize: 'A4' });
    expect(form.design).toMatchObject({ width: '8.27', height: '11.69' });
    expect(filled).toContain('Description');
    expect(filled).not.toContain('Material');
    // The filled form passes every check the empty one would fail on, except publishing media.
    expect(formProblems(form, { publishing: true }).map(p => p[0])).toEqual(['display']);
  });

  test('digital items get digital defaults and an output format', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'E-Invite', category: 'g1', productType: 'digital', renderer: 'einvite' };
    const { form } = withStandardValues(f);
    expect(form.production.digitalFormats).toEqual(['png', 'mp4']);
    expect(form.production.deliveryMethods).toEqual(['pickup', 'whatsapp']); // already set by emptyForm, kept
    expect(form.production.printWidth).toBe('');
    expect(formProblems(form).filter(p => tabFor(p[0]) === 'delivery')).toEqual([]);
  });

  test('a second run fills nothing', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'Banner', category: 'g1' };
    const once = withStandardValues(f).form;
    expect(withStandardValues(once).filled).toEqual([]);
  });

  test('image descriptions default to the product name', () => {
    const f = emptyForm();
    f.basic = { ...f.basic, title: 'Mug' };
    f.displayMedia.items = [{ url: 'a', kind: 'photo', alt: '' }, { url: 'b', kind: 'photo', alt: 'Side view' }];
    expect(withStandardValues(f).form.displayMedia.items.map(i => i.alt)).toEqual(['Mug', 'Side view']);
  });

  test('problems map to their tab', () => {
    expect(tabFor('production')).toBe('print');
    expect(tabFor('design')).toBe('print');
    expect(tabFor('formats')).toBe('delivery');
    expect(tabFor('pricing')).toBe('pricing');
    expect(TABS.map(t => t[0])).toContain('template');
  });
});
