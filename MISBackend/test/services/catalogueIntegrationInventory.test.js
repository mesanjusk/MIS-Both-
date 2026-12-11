'use strict';

const {
  inventoryCatalogueIntegration, mobileFormat, indianMobileKey,
} = require('../../src/services/catalogueIntegrationInventory');

// Minimal read-only fake: any write method throws, so the test also proves the
// inventory never writes.
function fakeDb(data) {
  const matches = (row, filter) => Object.entries(filter).every(([key, cond]) => {
    if (key === 'weddingCardVariants.0') return Boolean(row.weddingCardVariants && row.weddingCardVariants.length) === cond.$exists;
    return row[key] === cond;
  });
  const collection = (name) => {
    const rows = data[name] || [];
    const forbidden = () => { throw new Error(`write attempted on ${name}`); };
    return {
      estimatedDocumentCount: async () => rows.length,
      find: (filter = {}, { projection } = {}) => ({
        toArray: async () => rows.filter((row) => matches(row, filter)).map((row) => {
          if (!projection) return row;
          const out = { _id: row._id };
          for (const key of Object.keys(projection)) if (key in row) out[key] = row[key];
          return out;
        }),
      }),
      insertOne: forbidden, insertMany: forbidden, updateOne: forbidden, updateMany: forbidden,
      deleteOne: forbidden, deleteMany: forbidden, replaceOne: forbidden, bulkWrite: forbidden,
      createIndex: forbidden, drop: forbidden,
    };
  };
  return {
    databaseName: 'mis_test',
    listCollections: () => ({ toArray: async () => Object.keys(data).map((name) => ({ name })) }),
    collection,
  };
}

const data = {
  itemgroups: [
    { _id: 1, Item_group_uuid: 'g1', Item_group: 'Wedding Card', groupType: 'finished_goods' },
    { _id: 2, Item_group_uuid: 'g2', Item_group: 'Flex', parentGroup_uuid: 'g9', groupType: 'finished_goods' },
    { _id: 3, Item_group_uuid: 'g2', Item_group: 'flex', groupType: 'raw_materials' },
    { _id: 4, Item_group: 'Paper' },
  ],
  items: [
    { _id: 10, Item_uuid: 'i1', Item_group: 'Wedding Card', itemType: 'finished_item', isActive: true,
      weddingCardSubcategories: [{ code: 'SKM', label: 'SK(M)' }],
      weddingCardVariants: [
        { brand: 'SKM', code: '101', originalPrice: 12, images: [{ url: 'u', publicId: 'p' }] },
        { brand: 'SKM', code: '101', originalPrice: 12 },
        { brand: 'SKM', code: '102', originalPrice: 15, isDeleted: true },
      ] },
    { _id: 11, Item_uuid: 'i1', Item_group: 'Missing group', itemType: 'raw_material', isActive: false },
    { _id: 12, Item_group: 'Flex' },
  ],
  ratecards: [
    { _id: 20, rateCard_uuid: 'r1', itemUuid: 'i1', pricingType: 'per_sqft' },
    { _id: 21, rateCard_uuid: 'r2', itemUuid: 'gone', pricingType: 'slab', isActive: false },
    { _id: 22, rateCard_uuid: 'r3', pricingType: 'per_piece' },
  ],
  customers: [
    { _id: 30, Customer_uuid: 'c1', Customer_name: 'Secret Name', Mobile_number: '9876543210', PartyRoles: ['customer'] },
    { _id: 31, Customer_uuid: 'c2', Mobile_number: '+919876543210', PartyRoles: ['customer', 'vendor'] },
    { _id: 32, Customer_uuid: 'c2', Mobile_number: '' },
    { _id: 33, Mobile_number: '12345' },
  ],
  orders: [
    { _id: 40, Order_Number: 5, stage: 'print' },
    { _id: 41, Order_Number: 9, stage: 'delivered' },
    { _id: 42, Order_Number: 9 },
  ],
};

describe('catalogue integration inventory', () => {
  test('classifies mobile formats and the Indian number they mean', () => {
    expect(mobileFormat('9876543210')).toBe('ten_digit_indian');
    expect(mobileFormat('+919876543210')).toBe('plus91_e164');
    expect(mobileFormat('919876543210')).toBe('ninety_one_prefix');
    expect(mobileFormat('09876543210')).toBe('zero_prefix');
    expect(mobileFormat('98765 43210')).toBe('ten_digit_with_spaces_or_symbols');
    expect(mobileFormat('')).toBe('missing');
    expect(mobileFormat('12345')).toBe('unrecognised');
    expect(indianMobileKey('+91 98765-43210')).toBe('9876543210');
    expect(indianMobileKey('12345')).toBe('');
  });

  test('reports integrity counts without writing or leaking customer data', async () => {
    const report = await inventoryCatalogueIntegration(fakeDb(data));

    expect(report.collectionCounts.items).toBe(3);
    expect(report.collectionCounts.transactions).toBeNull();

    expect(report.itemGroups.uuid).toEqual({ missing: 1, keysUsedMoreThanOnce: 1, rowsSharingAKey: 2 });
    expect(report.itemGroups.names.keysUsedMoreThanOnce).toBe(1);
    expect(report.itemGroups.parentUuidNotFound).toBe(1);

    expect(report.items.uuid).toEqual({ missing: 1, keysUsedMoreThanOnce: 1, rowsSharingAKey: 2 });
    expect(report.items.groupNameNotFound).toBe(1);
    expect(report.items.activeFinishedItems).toBe(2);

    expect(report.rateCards.withoutItemUuid).toBe(1);
    expect(report.rateCards.itemUuidNotFound).toBe(1);

    expect(report.weddingCards.inItems).toMatchObject({
      documentsWithVariants: 1, variants: 3, archivedVariants: 1, variantsWithoutImage: 2,
      duplicateBrandCodeWithinADocument: 1, subcategoryCodes: 1,
    });
    expect(report.weddingCards.inItems.largestDocumentBytes).toBeGreaterThan(0);
    expect(report.weddingCards.inRateCards.variants).toBe(0);

    expect(report.customers.uuid.missing).toBe(1);
    expect(report.customers.sameIndianMobileAfterNormalising).toEqual({ keysUsedMoreThanOnce: 1, rowsSharingAKey: 2 });
    expect(report.customers.byPartyRole).toEqual({ customer: 2, vendor: 1, unset: 2 });

    expect(report.orders.highestOrderNumber).toBe(9);
    expect(report.orders.orderNumbers.keysUsedMoreThanOnce).toBe(1);
    expect(report.orders.byStage.unset).toBe(1);

    const text = JSON.stringify(report);
    expect(text).not.toContain('Secret Name');
    expect(text).not.toContain('9876543210');
  });
});
