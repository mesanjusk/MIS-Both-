const EmailHistory = require('../../src/repositories/EmailHistory');
const { AppSetting } = require('../../src/repositories/appSetting');
const sanjusk = require('../../src/services/sanjuskApiService');
const { syncVendor } = require('../../src/services/printSentWhatsAppService');

const phone = '919876543210';
const since = '2026-11-30T05:00:00.000Z';
const nextSince = '2026-12-01T05:00:00.000Z';
const afterId = '100000000000000000000001';
const nextAfterId = '100000000000000000000002';
const document = { id: nextAfterId, messageId: 'wamid.print', direction: 'outgoing', type: 'document',
  to: phone, timestamp: nextSince, filename: 'Print.cdr', text: 'private caption' };

afterEach(() => jest.restoreAllMocks());

function mockSync() {
  jest.spyOn(AppSetting, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({
    key: `print_sent_whatsapp_vendor:${phone}`, value: { name: 'Press', since, afterId },
  }) });
  jest.spyOn(AppSetting, 'exists').mockResolvedValue({ _id: 'vendor' });
  const update = jest.spyOn(AppSetting, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
  const store = jest.spyOn(EmailHistory, 'bulkWrite').mockResolvedValue({ upsertedCount: 1 });
  const fetch = jest.spyOn(sanjusk, 'listMessages').mockResolvedValue({ nextSince, nextAfterId, data: [
    document, { ...document, id: 'duplicate' }, { ...document, type: 'image' },
    { ...document, direction: 'incoming' }, { ...document, to: '918765432109' },
    { ...document, status: 'failed' },
  ] });
  return { update, store, fetch };
}

test('syncs only outgoing documents for the configured chat and never overwrites receipt status', async () => {
  const { update, store, fetch } = mockSync();
  await syncVendor('vendor');
  expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ phone, since, afterId, direction: 'outgoing' }));
  expect(store.mock.calls[0][0]).toHaveLength(1);
  const { updateOne } = store.mock.calls[0][0][0];
  expect(updateOne).toEqual({
    filter: { emailId: expect.stringMatching(/^print-whatsapp-/) },
    update: { $setOnInsert: {
      emailId: updateOne.filter.emailId, source: 'print_sent', channel: 'whatsapp', status: 'sent',
      toEmail: `whatsapp:${phone}`, toName: 'Press', sentAt: new Date(nextSince),
      attachments: [{ originalName: 'Print.cdr', mimeType: '', storageMethod: 'whatsapp_document' }],
    } }, upsert: true, timestamps: false,
  });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ _id: 'vendor' }), { $set: {
    'value.lastSyncAt': expect.any(Date), 'value.syncError': '', 'value.since': nextSince, 'value.afterId': nextAfterId,
  } });
});

test('preserves the cursor and retries a page if storing it fails', async () => {
  const { update, store } = mockSync();
  store.mockRejectedValueOnce(new Error('database unavailable'));
  await syncVendor('vendor');
  expect(update.mock.calls[0][1]).toEqual({ $set: { 'value.syncError': expect.stringContaining('retry') } });
  expect(update.mock.calls[1][1]).toEqual({ $unset: { 'value.lease': '', 'value.leaseUntil': '' } });
  await syncVendor('vendor');
  expect(store.mock.calls[1][0]).toEqual(store.mock.calls[0][0]);
});
