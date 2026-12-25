require('../helpers/mongoSetup');

// A small in-memory Drive: enough of files.list/get/create/update for the
// queries the service makes.
function fakeDrive() {
  const items = new Map();
  let seq = 0;
  const add = (props) => {
    const id = props.id || `id${++seq}`;
    items.set(id, { trashed: false, parents: [], ...props, id });
    return id;
  };
  const notFound = () => Object.assign(new Error('File not found'), { code: 404 });
  const drive = {
    files: {
      list: jest.fn(async ({ q }) => {
        const parent = q.match(/'([^']+)' in parents/)?.[1];
        const mime = q.match(/mimeType = '([^']+)'/)?.[1];
        const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)?.[1]?.replace(/\\'/g, "'");
        const files = [...items.values()].filter((f) => !f.trashed && (!parent || f.parents.includes(parent))
          && (!mime || f.mimeType === mime) && (!name || f.name === name));
        return { data: { files: files.map((f) => ({ ...f })), nextPageToken: null } };
      }),
      get: jest.fn(async ({ fileId }) => {
        const f = items.get(fileId);
        if (!f) throw notFound();
        return { data: { ...f } };
      }),
      create: jest.fn(async ({ requestBody }) => ({ data: { id: add({ ...requestBody }) } })),
      update: jest.fn(async ({ fileId, requestBody = {}, addParents, removeParents }) => {
        const f = items.get(fileId);
        if (!f) throw notFound();
        Object.assign(f, requestBody);
        if (addParents) f.parents = [...f.parents.filter((p) => p !== removeParents), addParents];
        return { data: { id: fileId } };
      }),
    },
  };
  return { drive, items, add };
}

let mockFake;
jest.mock('../../src/services/googleDriveOAuthService', () => ({
  getAuthorizedDriveClient: async () => mockFake.drive,
}));

const Orders = require('../../src/repositories/order');
const Customers = require('../../src/repositories/customer');
const DesignFileLink = require('../../src/repositories/DesignFileLink');
const { DriveClientShortcut } = require('../../src/repositories/driveClientShortcut');
const Service = require('../../src/services/driveClientFolderService');

const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';

const customer = (uuid, name, mobile = `9${uuid.replace(/\D/g, '').padStart(9, '0')}`) =>
  Customers.create({ Customer_uuid: uuid, Customer_name: name, Mobile_number: mobile, Customer_group: 'Customer' });
const order = (number, customerUuid, extra = {}) =>
  Orders.collection.insertOne({ Order_Number: number, Order_uuid: `o-${number}`, Customer_uuid: customerUuid, ...extra });

/** Daily Work / 1 Month / 04 April 2026 / 01.04.2026 / {Final, Printing} */
function buildTree() {
  mockFake = fakeDrive();
  const { add } = mockFake;
  const work = add({ name: 'Daily Work', mimeType: FOLDER });
  add({ name: '0 Today', mimeType: FOLDER, parents: [work] });
  const month = add({ id: 'archive', name: '1 Month', mimeType: FOLDER, parents: [work] });
  const april = add({ name: '04 April 2026', mimeType: FOLDER, parents: [month] });
  const day = add({ name: '01.04.2026', mimeType: FOLDER, parents: [april] });
  const final = add({ name: '5.Final', mimeType: FOLDER, parents: [day] });
  const printing = add({ name: 'Printing', mimeType: FOLDER, parents: [day] });
  const ready = add({ name: '4.Ready2Print', mimeType: FOLDER, parents: [day] });
  return { work, month, day, final, printing, ready };
}

const shortcutsIn = (folderId) => [...mockFake.items.values()]
  .filter((f) => f.mimeType === SHORTCUT && !f.trashed && f.parents.includes(folderId));
const folderNamed = (parent, name) => [...mockFake.items.values()]
  .find((f) => f.mimeType === FOLDER && !f.trashed && f.parents.includes(parent) && f.name === name);

beforeEach(() => {
  process.env.DRIVE_ARCHIVE_FOLDER_ID = 'archive';
  delete process.env.DRIVE_CLIENTS_FOLDER_ID;
});

test('reads order numbers and customer names out of file names', () => {
  expect(Service.orderNumberOf('153 - Ramesh - Card.cdr')).toBe(153);
  expect(Service.orderNumberOf('ORD-77 Job.cdr')).toBe(77);
  expect(Service.orderNumberOf('Ramesh.cdr')).toBeNull();
  expect(Service.customerHintOf('153 - Ramesh Patil - Card - 98765.cdr')).toBe('ramesh patil');
  expect(Service.isPrintingFolderName('6.Printing')).toBe(true);
  expect(Service.isPrintingFolderName('4.Ready2Print')).toBe(false);
  expect(Service.isFinalFolderName('5.Final')).toBe(true);
});

test('dry run reports what would change and writes nothing', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  const before = mockFake.items.size;

  const report = await Service.runSweep({ dryRun: true });

  expect(report.clientsFolder.wouldCreate).toBe(true);
  expect(report).toMatchObject({ scanned: 1, matched: 1, foldersCreated: 1, shortcutsCreated: 1 });
  expect(mockFake.items.size).toBe(before);
  expect(mockFake.drive.files.create).not.toHaveBeenCalled();
  expect(await DriveClientShortcut.countDocuments()).toBe(0);
});

test('one-time run: customer folders with shortcuts to Final files and Printing folders', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh', '9000000001');
  await customer('c-2', 'Sita');
  await order(153, 'c-1');
  await order(154, 'c-2');
  await order(155, 'temp', { isTemporary: true });
  const card = mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  const linked = mockFake.add({ name: 'Sita invite.cdr', parents: [tree.final] });
  await DesignFileLink.create({ driveFileId: linked, customerUuid: 'c-2', customerName: 'Sita' });
  const printFolder = mockFake.add({ name: '153 Vendor - Ramesh', mimeType: FOLDER, parents: [tree.printing] });
  mockFake.add({ name: 'photo.jpg', parents: [printFolder] }); // inside an order folder: not linked on its own
  mockFake.add({ name: '154 - Sita - Card.cdr', parents: [tree.ready] }); // numbered file elsewhere
  mockFake.add({ name: '155 - Someone.cdr', parents: [tree.final] }); // temp order: skipped
  mockFake.add({ name: '999 - Nobody.cdr', parents: [tree.final] }); // no such order

  const report = await Service.runSweep({ dryRun: false });

  const clients = folderNamed(tree.work, '3 Clients');
  expect(clients).toBeTruthy();
  const ramesh = folderNamed(clients.id, 'Ramesh');
  const sita = folderNamed(clients.id, 'Sita');
  expect(shortcutsIn(ramesh.id).map((s) => [s.name, s.shortcutDetails.targetId]).sort()).toEqual([
    ['153 - Ramesh - Card.cdr', card],
    ['153 Vendor - Ramesh', printFolder],
  ]);
  expect(shortcutsIn(sita.id).map((s) => s.name).sort()).toEqual(['154 - Sita - Card.cdr', 'Sita invite.cdr']);
  expect(report).toMatchObject({ matched: 4, unmatched: 2, shortcutsCreated: 4, foldersCreated: 2, failed: 0 });
  expect(report.unmatchedItems.map((u) => u.reason).sort()).toEqual(['order_not_found', 'temporary_order']);
  // The originals are untouched.
  expect(mockFake.items.get(card).parents).toEqual([tree.final]);
});

test('running again makes nothing twice, and follows a rename and a customer change', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh');
  await customer('c-2', 'Sita');
  await order(153, 'c-1');
  const card = mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  await Service.runSweep({ dryRun: false });

  const again = await Service.runSweep({ dryRun: false });
  expect(again).toMatchObject({ shortcutsCreated: 0, foldersCreated: 0, alreadyThere: 1 });

  mockFake.items.get(card).name = '153 - Ramesh - Card v2.cdr';
  const renamed = await Service.runSweep({ dryRun: false });
  expect(renamed.shortcutsRenamed).toBe(1);

  await Orders.updateOne({ Order_Number: 153 }, { $set: { Customer_uuid: 'c-2' } });
  const moved = await Service.runSweep({ dryRun: false });
  expect(moved.shortcutsMoved).toBe(1);

  const clients = folderNamed(tree.work, '3 Clients');
  expect(shortcutsIn(folderNamed(clients.id, 'Ramesh').id)).toHaveLength(0);
  expect(shortcutsIn(folderNamed(clients.id, 'Sita').id).map((s) => s.name)).toEqual(['153 - Ramesh - Card v2.cdr']);
});

test('two customers with the same name get separate folders', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh', '9000000001');
  await customer('c-2', 'Ramesh', '9000000002');
  await order(153, 'c-1');
  await order(154, 'c-2');
  mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  mockFake.add({ name: '154 - Ramesh - Card.cdr', parents: [tree.final] });

  await Service.runSweep({ dryRun: false });

  const clients = folderNamed(tree.work, '3 Clients');
  const names = [...mockFake.items.values()].filter((f) => f.mimeType === FOLDER && f.parents.includes(clients.id)).map((f) => f.name).sort();
  expect(names).toEqual(['Ramesh', 'Ramesh - 9000000002']);
});

test('after Confirm Final: links 1 Month files only once switched on', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  const card = mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  const today = folderNamed(tree.work, '0 Today').id;
  const working = mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [today] });

  expect(await Service.syncConfirmedFile({ fileId: card })).toBeNull(); // off by default
  await Service.setEnabled(true);

  const result = await Service.syncConfirmedFile({ fileId: card });
  expect(result.shortcutsCreated).toBe(1);
  const skipped = await Service.syncConfirmedFile({ fileId: working });
  expect(skipped.scanned + skipped.shortcutsCreated).toBe(0);
});

test('when Drive hides the parent of 1 Month: preview still works, and a pasted folder link is used', async () => {
  const tree = buildTree();
  mockFake.items.get('archive').parents = []; // 1 Month shared on its own
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });

  const preview = await Service.runSweep({ dryRun: true });
  expect(preview.clientsFolder.needsLocation).toBe(true);
  expect(preview).toMatchObject({ matched: 1, shortcutsCreated: 1 });
  await expect(Service.runSweep({ dryRun: false })).rejects.toThrow(/paste its link/);

  const mine = mockFake.add({ id: 'myClientsFolder1', name: 'My Clients', mimeType: FOLDER });
  expect(Service.folderIdFromLink('https://drive.google.com/drive/folders/myClientsFolder1?usp=sharing')).toBe(mine);
  await expect(Service.setClientsFolder('https://drive.google.com/drive/folders/archive')).rejects.toThrow();
  await Service.setClientsFolder(`https://drive.google.com/drive/folders/${mine}`);

  const report = await Service.runSweep({ dryRun: false });
  expect(report.shortcutsCreated).toBe(1);
  expect(shortcutsIn(folderNamed(mine, 'Ramesh').id)).toHaveLength(1);
});

test('when Drive hides the parent of 1 Month: a shared "3 Clients" folder is found by name', async () => {
  const tree = buildTree();
  mockFake.items.get('archive').parents = [];
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  const shared = (id, canAddChildren) => mockFake.add({ id, name: '3 Clients', mimeType: FOLDER, capabilities: { canAddChildren } });

  shared('viewOnlyClients', false); // cannot be written to
  await expect(Service.runSweep({ dryRun: false })).rejects.toThrow(/share it as Editor/);

  const right = shared('sharedClients', true);
  const report = await Service.runSweep({ dryRun: false });
  expect(report.shortcutsCreated).toBe(1);
  expect(shortcutsIn(folderNamed(right, 'Ramesh').id)).toHaveLength(1);
  expect((await Service.status()).clientsFolderId).toBe(right);
});

test('two shared "3 Clients" folders are never guessed between', async () => {
  buildTree();
  mockFake.items.get('archive').parents = [];
  for (const id of ['clientsOne', 'clientsTwo']) {
    mockFake.add({ id, name: '3 Clients', mimeType: FOLDER, capabilities: { canAddChildren: true } });
  }
  await expect(Service.runSweep({ dryRun: false })).rejects.toThrow(/paste its link/);
  expect((await Service.status()).clientsFolderId).toBeNull();
});

test('after 3 Clients changes to another folder, everything moves there and the old one is not used', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  const card = mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  const oldRoot = mockFake.add({ id: 'oldClients000', name: '3 Clients', mimeType: FOLDER });
  const newRoot = mockFake.add({ id: 'newClients000', name: '3 Clients', mimeType: FOLDER });
  await Service.setClientsFolder(oldRoot);
  await Service.runSweep({ dryRun: false });
  const oldFolder = folderNamed(oldRoot, 'Ramesh');

  mockFake.items.delete(oldRoot); // no longer shared with MIS
  oldFolder.parents = []; // so Drive hides the parent of its customer folders
  await Service.setClientsFolder(newRoot);
  const report = await Service.runSweep({ dryRun: false });

  expect(report).toMatchObject({ foldersCreated: 1, shortcutsMoved: 1, failed: 0 });
  expect(shortcutsIn(folderNamed(newRoot, 'Ramesh').id).map((s) => s.shortcutDetails.targetId)).toEqual([card]);
  expect(shortcutsIn(oldFolder.id)).toHaveLength(0);
  expect(await Service.runSweep({ dryRun: false })).toMatchObject({ foldersCreated: 0, shortcutsMoved: 0, alreadyThere: 1 });
});

test('a customer folder kept in a sub-folder of 3 Clients is still reused', async () => {
  const tree = buildTree();
  await customer('c-1', 'Ramesh');
  await order(153, 'c-1');
  mockFake.add({ name: '153 - Ramesh - Card.cdr', parents: [tree.final] });
  await Service.runSweep({ dryRun: false });
  const clients = folderNamed(tree.work, '3 Clients');
  const group = mockFake.add({ name: 'Regular', mimeType: FOLDER, parents: [clients.id] });
  folderNamed(clients.id, 'Ramesh').parents = [group];
  expect(await Service.runSweep({ dryRun: false })).toMatchObject({ foldersCreated: 0, alreadyThere: 1 });
});
