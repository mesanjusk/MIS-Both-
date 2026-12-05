jest.mock('../../src/services/googleDriveOAuthService', () => ({}));
const { classifyFiles, inspectOrderFiles } = require('../../src/services/designCoverageService');
const Orders = require('../../src/repositories/order');
const Links = require('../../src/repositories/DesignFileLink');

test('reports skipped artwork, separates historical files, and ignores the active blank', () => {
  const daily = (id, name, stage = 1) => ({ id, name, stage, area: 'daily', directStage: true });
  const result = classifyFiles([
    daily('blank', '1565.cdr'), daily('confirmed', '1560 Job.cdr'), daily('copy', '1560 Job.cdr'),
    daily('old', '1559 Job.cdr'), daily('pending', '1561 Job.cdr'), daily('final', '1562 Job.cdr', 5),
    { id: 'archive', name: '1549 Job.cdr', area: 'archive', stage: null },
  ], [{ Order_Number: 1560, driveFile: { fileId: 'confirmed' } }], [], { fileId: 'blank', catchUpFrom: 1560 });
  expect(result.stats).toMatchObject({ blank: 1, linked: 1, matchedByNumber: 1 });
  expect(result.missing.map(({ number, reason }) => [number, reason])).toEqual([
    [1549, 'archive_file_without_order'], [1559, 'before_catch_up_start'],
    [1561, 'active_file_without_order'], [1562, 'outside_intake_stage'],
  ]);
});

test('checks unseen Drive references without marking an alternative live link missing', async () => {
  const files = [{ id: 'backup-link' }];
  const order = (number, fileId, status = 'created') => ({ Order_Number: number, Order_uuid: `order-${number}`, driveFile: { fileId, status } });
  const drive = { files: { get: jest.fn(async ({ fileId }) => {
    if (fileId === 'deleted') throw Object.assign(Error('Not found'), { code: 404 });
    if (fileId === 'unverified') throw Object.assign(Error('Limited'), { code: 429 });
    return { data: { trashed: false } };
  }) } };
  const result = await inspectOrderFiles(drive, files, [order(1, 'deleted'), order(2, 'unverified'), order(3, 'external'), order(4, 'old-id'), order(5, null, 'failed')], [
    { orderUuid: 'order-4', driveFileId: 'backup-link' },
  ]);
  expect(result).toEqual({ checked: 4, missing: [1], unverified: [2], repaired: [], copiesNeedReview: [], failedCopy: [5], noReference: 1 });
  expect(drive.files.get).toHaveBeenCalledTimes(3);
});

test('repairs a stale link only for a verified unique exact-name archive copy', async () => {
  const orders = [1, 2, 3].map(number => ({ Order_Number: number, Order_uuid: `order-${number}`, driveFile: { fileId: `gone-${number}`, name: `${number} Job.cdr` } }));
  const files = [
    { id: 'exact', name: '1 Job.cdr', area: 'archive' },
    { id: 'different', name: '2 Different.cdr', area: 'archive' },
    { id: 'copy-a', name: '3 Job.cdr', area: 'archive' },
    { id: 'copy-b', name: '3 Job.cdr', area: 'archive' },
  ];
  const drive = { files: { get: jest.fn(async ({ fileId }) => {
    if (fileId.startsWith('gone-')) throw Object.assign(Error('Not found'), { code: 404 });
    return { data: { id: fileId, name: '1 Job.cdr', parents: ['archive'] } };
  }) } };
  jest.spyOn(Orders, 'exists').mockResolvedValue(null);
  jest.spyOn(Links, 'exists').mockResolvedValue(null);
  const update = jest.spyOn(Orders, 'updateOne').mockResolvedValue({ modifiedCount: 1 });
  try {
    const report = await inspectOrderFiles(drive, files, orders, [], true);
    expect(report.repaired).toEqual([1]);
    expect(report.copiesNeedReview).toEqual([2, 3]);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ Order_uuid: 'order-1', 'driveFile.fileId': 'gone-1', 'driveFile.name': '1 Job.cdr' }, {
      $set: expect.objectContaining({ 'driveFile.fileId': 'exact', 'driveFile.folderId': 'archive' }),
    });
  } finally {
    jest.restoreAllMocks();
  }
});
