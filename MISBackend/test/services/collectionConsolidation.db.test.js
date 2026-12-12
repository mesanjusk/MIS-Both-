require('../helpers/mongoSetup');
const mongoose = require('mongoose');
const Customergroup = require('../../src/repositories/customergroup');
const Taskgroup = require('../../src/repositories/taskgroup');
const Usergroup = require('../../src/repositories/usergroup');
const OperationsAuditLog = require('../../src/repositories/operationsAuditLog');
const WhatsAppActionLog = require('../../src/repositories/WhatsAppActionLog');
const { ensureConsolidatedCollections } = require('../../src/services/collectionConsolidationService');

beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
});

describe('startup consolidation against a real MongoDB', () => {
  test('rows from the old collections are readable through the unchanged models', async () => {
    const db = mongoose.connection.db;
    await db.collection('customergroups').insertMany([{ Customer_group: 'Retail' }, { Customer_group: 'Office & Vendor' }]);
    await db.collection(' taskgroups').insertOne({ Task_group: 'Design', Id: 1 });
    await db.collection('usergroups').insertOne({ User_group: 'Admin User', modulePermissions: { viewOrders: true } });
    await db.collection('operationsAuditLogs').insertOne({ action: 'edit', entityType: 'user', createdAt: new Date() });
    await db.collection('whatsappActionLogs').insertOne({ phone: '919876543210', action: 'stage', result: 'success' });

    const result = await ensureConsolidatedCollections();
    expect(result.complete).toBe(true);

    expect((await Customergroup.find().lean()).map((r) => r.Customer_group).sort()).toEqual(['Office & Vendor', 'Retail']);
    expect(await Taskgroup.findOne({ Task_group: 'Design' }).lean()).toMatchObject({ Id: 1 });
    expect(await Usergroup.findOne({ User_group: 'Admin User' }).lean()).toMatchObject({ modulePermissions: { viewOrders: true } });
    expect(await OperationsAuditLog.countDocuments()).toBe(1);
    expect(await WhatsAppActionLog.countDocuments()).toBe(1);
    // Lists stay separate inside the shared collection.
    expect(await Taskgroup.countDocuments()).toBe(1);

    // Sources untouched for rollback.
    expect(await db.collection('customergroups').countDocuments()).toBe(2);

    // A second start copies nothing and keeps post-deploy edits.
    await Customergroup.updateOne({ Customer_group: 'Retail' }, { Customer_group: 'Retail Shop' });
    expect(await ensureConsolidatedCollections()).toEqual({ complete: true, copied: {} });
    expect(await Customergroup.findOne({ Customer_group: 'Retail Shop' }).lean()).not.toBeNull();
  });

  test('new rows written through the models carry their type', async () => {
    await ensureConsolidatedCollections();
    await Customergroup.create({ Customer_group: 'Wholesale' });
    const raw = await mongoose.connection.db.collection('lookups').findOne({ Customer_group: 'Wholesale' });
    expect(raw.lookupType).toBe('customergroup');
  });
});
