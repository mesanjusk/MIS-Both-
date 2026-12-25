// A designer saves straight into 5.Final, skipping 1.New Design.
require('../helpers/mongoSetup');
jest.mock('../../src/services/googleDriveOAuthService', () => ({ getAuthorizedDriveClient: jest.fn() }));
const { getAuthorizedDriveClient } = require('../../src/services/googleDriveOAuthService');
const { AppSetting } = require('../../src/repositories/appSetting');
const Orders = require('../../src/repositories/order');
const Counter = require('../../src/repositories/counter');
const Links = require('../../src/repositories/DesignFileLink');
const { tick } = require('../../src/services/designIntakeService');
const { createEarlyPrintFolders } = require('../../src/services/earlyPrintFolderService');

const FOLDER = 'application/vnd.google-apps.folder';
const KEY = 'automatic_design_intake_v1';
let files;
let drive;
const env = { ...process.env };
const state = async () => (await AppSetting.findOne({ key: KEY }).lean()).value;

beforeEach(async () => {
  Object.assign(process.env, { DRIVE_DAILY_FOLDER_ID: 'daily', DRIVE_TEMPLATE_FILE_ID: 'template' });
  const dir = (id, name) => ({ id, name, mimeType: FOLDER, parents: ['daily'] });
  files = [
    dir('new', '1.New Design'), dir('ready', '4.Ready2Print'), dir('final', '5.Final'), dir('printing', '6.Printing'),
    { id: 'template', name: 'template.cdr', md5Checksum: 'm', size: '9', parents: ['x'] },
    { id: 'blank', name: '1694.cdr', md5Checksum: 'm', size: '9', parents: ['new'], appProperties: { misIntakeSlot: 'slot' } },
  ];
  const find = (id) => files.find((f) => f.id === id);
  drive = { files: {
    list: jest.fn(async ({ q }) => ({ data: { files: files.filter((f) => q.includes(`'${f.parents[0]}' in parents`) && (!q.includes('mimeType') || f.mimeType === FOLDER)) } })),
    get: jest.fn(async ({ fileId }) => ({ data: find(fileId) })),
    update: jest.fn(async ({ fileId, requestBody }) => ({ data: Object.assign(find(fileId), requestBody) })),
    create: jest.fn(async ({ requestBody }) => { const f = { id: `n${files.length}`, ...requestBody }; files.push(f); return { data: f }; }),
    copy: jest.fn(async ({ requestBody }) => { const f = { id: `n${files.length}`, md5Checksum: 'm', size: '9', ...requestBody }; files.push(f); return { data: f }; }),
  } };
  getAuthorizedDriveClient.mockResolvedValue(drive);
  await Counter.collection.insertOne({ _id: 'order_number', seq: 1694 });
  await AppSetting.create({ key: KEY, value: { enabled: true, number: 1694, fileId: 'blank', slotKey: 'slot', catchUpFrom: 1600 } });
});
afterAll(() => {
  for (const key of ['DRIVE_DAILY_FOLDER_ID', 'DRIVE_TEMPLATE_FILE_ID']) {
    if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
});

test('creates the order, frees the blank for the next number, then gets its Printing folder', async () => {
  files.push({ id: 'art', name: '1694 Neon Classes.cdr', parents: ['final'] });
  await tick();
  await tick();
  const orders = await Orders.find({}).lean();
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ Order_Number: 1694, isTemporary: true, stage: 'ready_to_print', driveFile: { fileId: 'art' } });
  expect(await Links.findOne({ driveFileId: 'art' }).lean()).toMatchObject({ orderNumber: 1694, stageNumber: 5, stageLabel: 'Final' });
  expect(files.find((f) => f.id === 'blank').name).toBe('1695.cdr');
  expect(await state()).toMatchObject({ number: 1695, error: '' });
  expect(await createEarlyPrintFolders(drive)).toEqual(['1694 Neon Classes']);
});

test('several artworks of one job in Final make one order and do not stop the intake', async () => {
  files.push({ id: 'b', name: '1694 Neon front.cdr', parents: ['final'] }, { id: 'a', name: '1694 Neon back.cdr', parents: ['final'] });
  for (let i = 0; i < 4; i += 1) await tick();
  expect((await Orders.find({}).lean()).map((o) => [o.Order_Number, o.driveFile.fileId])).toEqual([[1694, 'a']]);
  expect(await state()).toMatchObject({ number: 1695, error: '' });
  expect((await state()).catchUpError || '').toBe('');
});

test('a working copy wins over a finished one in Final', async () => {
  files.push({ id: 'done', name: '1694 A.cdr', parents: ['final'] }, { id: 'work', name: '1694 B.cdr', parents: ['ready'] });
  await tick();
  expect((await Orders.findOne({ Order_Number: 1694 }).lean()).driveFile.fileId).toBe('work');
});

test('leaves confirmed orders and older unknown numbers in Final alone', async () => {
  await Orders.collection.insertOne({ Order_Number: 1690, Order_uuid: 'o1690', isTemporary: false, driveFile: { fileId: 'x' } });
  files.push({ id: 'c', name: '1690 - Neon - VC.cdr', parents: ['final'] }, { id: 'old', name: '1500 Old.cdr', parents: ['final'] });
  await tick();
  expect(await Orders.countDocuments()).toBe(1);
  expect((await state()).catchUpError || '').toBe('');
});
