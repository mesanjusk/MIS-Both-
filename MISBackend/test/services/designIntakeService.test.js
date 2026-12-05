jest.mock('../../src/services/googleDriveOAuthService', () => ({ getAuthorizedDriveClient: jest.fn() }));
const { claimedName, blankName, tick } = require('../../src/services/designIntakeService');
const { getAuthorizedDriveClient } = require('../../src/services/googleDriveOAuthService');
const { AppSetting } = require('../../src/repositories/appSetting');
const Counter = require('../../src/repositories/counter');
const Orders = require('../../src/repositories/order');
const Customers = require('../../src/repositories/customer');
const Links = require('../../src/repositories/DesignFileLink');
const Activity = require('../../src/repositories/dashboardActivityLog');
test('only a renamed CDR with the exact reserved number claims a slot', () => {
  expect(blankName(1501)).toBe('1501.cdr');
  expect(claimedName('1501 XYZ.cdr', 1501)).toBe('XYZ');
  expect(claimedName('1501 - XYZ.CDR', 1501)).toBe('XYZ');
  expect(claimedName('ORD-1501 XYZ.cdr', 1501)).toBe('XYZ');
  for (const name of ['1501.cdr','15010 XYZ.cdr','1501 XYZ.pdf','1501 XYZ backup.cdr','1501 XYZ - Copy.cdr','1501 -.cdr']) expect(claimedName(name, 1501)).toBe('');
});

test('intake state updates remain scoped to the existing setting value', () => {
  const { stateFields } = require('../../src/services/designIntakeService');
  expect(stateFields({ number: 1501, fileId: null })).toEqual({ 'value.number': 1501, 'value.fileId': null });
  const mongoose = require('mongoose');
  expect(mongoose.models.DesignIntakeState).toBeUndefined();
  expect(mongoose.models.AppSetting.collection.name).toBe('app_settings');
});

test('replacement recovery accepts only a unique exact reserved-number claim, not unnumbered or backup files', () => {
 const { replacementCandidates, stageNumber } = require('../../src/services/designIntakeService');
 const slot = { number: 1489, fileId: 'original', slotKey: 'token' };
 const files = [{ id: 'new', name: '1489 Customer.cdr' }, { id: 'original', name: '1489 Old.cdr' }, { id: 'other', name: '1490 Customer.cdr' }, { id: 'unnumbered', name: 'Customer.cdr' }, { id: 'backup', name: '1489 Customer - copy.cdr' }, { id: 'tagged', name: '1489 Other.cdr', appProperties: { misIntakeSlot: 'another' } }];
 expect(replacementCandidates(files, slot, null).map(f => f.id)).toEqual(['new']);
 expect(stageNumber({ name: '1.New Design' })).toBe(1);
 expect(stageNumber({ name: '7.Approval' })).toBe(7);
 expect(stageNumber({ name: '11. Archive' })).toBe(11);
});


test('Save As leaves a valid separate exact-number artwork as the only claim', () => {
  const { replacementCandidates, occupiedNumbers } = require('../../src/services/designIntakeService');
  const slot = { number:1511, fileId:'blank', slotKey:'token' };
  const blank = {id:'blank',name:'1511.cdr',appProperties:{misIntakeSlot:'token'}};
  const files = [blank, {id:'art',name:'1511 XYZ.cdr'}, {id:'backup',name:'1511 XYZ - Copy.cdr'}, {id:'folder',name:'1511 Folder.cdr',mimeType:'application/vnd.google-apps.folder'}, {id:'other',name:'1512 Design.cdr'}];
  expect(replacementCandidates(files,slot,blank).map(f => f.id)).toEqual(['art']);
  expect([...occupiedNumbers(files)]).toEqual([1511,1512]);
  expect(replacementCandidates([...files,{id:'art2',name:'1511 Other.cdr'}],slot,blank)).toHaveLength(2);
});
test('only a verified unchanged worker blank may be recycled; modified or unverified data is preserved', () => {
  const { saveAsRetirement } = require('../../src/services/designIntakeService');
  const slot = {number:1511,fileId:'blank',slotKey:'token'};
  const original = {id:'blank',name:'1511.cdr',parents:['new'],appProperties:{misIntakeSlot:'token'},md5Checksum:'same',size:'8877'};
  const template = {id:'template',md5Checksum:'same',size:'8877'};
  expect(saveAsRetirement(original,template,slot,'new',false)).toBe('reuse');
  expect(saveAsRetirement({...original,md5Checksum:'edited'},template,slot,'new',false)).toBe('backup');
  expect(saveAsRetirement({...original,md5Checksum:undefined},template,slot,'new',false)).toBe('backup');
  expect(saveAsRetirement({...original,appProperties:{}},template,slot,'new',false)).toBe('backup');
  expect(saveAsRetirement(original,template,slot,'new',true)).toBe('conflict');
  expect(saveAsRetirement({...original,name:'1511 Artwork.cdr'},template,slot,'new',false)).toBe('leave');
  expect(saveAsRetirement({...original,trashed:true},template,slot,'new',false)).toBe('leave');
  expect(saveAsRetirement({...original,parents:['old']},template,slot,'new',false)).toBe('leave');
  expect(saveAsRetirement({...original,id:'other'},template,slot,'new',false)).toBe('leave');
});


test('recover a higher number on the same unchanged blank after a manual or desktop rename', () => {
 const { recoveredBlankNumber } = require('../../src/services/designIntakeService');
 const slot = {number:1511,fileId:'blank',slotKey:'old'};
 const original = {id:'blank',name:'1512.cdr',parents:['new'],md5Checksum:'same',size:'8877'};
 const template = {id:'template',md5Checksum:'same',size:'8877'};
 expect(recoveredBlankNumber(original,template,slot,'new')).toBe(1512);
 for (const change of [{id:'other'},{name:'1511.cdr'},{name:'1510.cdr'},{name:'1512 Baba.cdr'},{md5Checksum:'modified'},{md5Checksum:undefined},{parents:['old']},{trashed:true}]) {
   expect(recoveredBlankNumber({...original,...change},template,slot,'new')).toBeNull();
 }
});

test('creates the reserved order when Desktop replaces a missing blank with artwork in Old Design', async () => {
  const previousFolder = process.env.DRIVE_DAILY_FOLDER_ID;
  const previousTemplate = process.env.DRIVE_TEMPLATE_FILE_ID;
  process.env.DRIVE_DAILY_FOLDER_ID = 'daily';
  process.env.DRIVE_TEMPLATE_FILE_ID = 'template';
  const slot = { number: 1560, fileId: 'missing-blank', slotKey: 'slot', enabled: true };
  const art = { id: 'art', name: '1560 Customer.cdr', parents: ['old'] };
  const folder = (id, name) => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
  const drive = { files: {
    list: jest.fn(async ({ q }) => ({ data: { files: q.includes("'daily' in parents")
      ? [folder('new', '1 New Design'), folder('old', '2 Old Design')]
      : [art].filter(file => q.includes(`'${file.parents[0]}' in parents`)) } })),
    get: jest.fn(async ({ fileId }) => {
      if (fileId === slot.fileId) throw Object.assign(Error('File missing'), { code: 404 });
      return { data: fileId === art.id ? art : { id: 'template' } };
    }),
    update: jest.fn(),
  } };
  const query = (value) => ({ lean: async () => value });
  getAuthorizedDriveClient.mockResolvedValue(drive);
  jest.spyOn(AppSetting, 'findOne').mockReturnValue(query({ value: slot }));
  jest.spyOn(AppSetting, 'findOneAndUpdate').mockReturnValue(query({ value: slot }));
  jest.spyOn(Counter, 'findById').mockReturnValue(query({ seq: 1560 }));
  const save = jest.spyOn(AppSetting, 'updateOne').mockResolvedValue({ matchedCount: 1 });
  jest.spyOn(Orders, 'find').mockReturnValue({ ...query([]), select: () => ({ limit: () => query([]) }) });
  jest.spyOn(Orders, 'findOne').mockReturnValue(query(null));
  jest.spyOn(Orders, 'exists').mockResolvedValue(null);
  const createOrder = jest.spyOn(Orders, 'create').mockImplementation(async (order) => order);
  jest.spyOn(Customers, 'findOne').mockReturnValue(query({ Customer_uuid: 'placeholder' }));
  jest.spyOn(Links, 'findOne').mockReturnValue(query(null));
  jest.spyOn(Links, 'exists').mockResolvedValue(null);
  const link = jest.spyOn(Links, 'updateOne').mockResolvedValue({ matchedCount: 1 });
  jest.spyOn(Activity, 'create').mockResolvedValue({});

  try {
    await tick();
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({
      Order_Number: 1560, stage: 'old_design', isTemporary: true,
      driveFile: expect.objectContaining({ fileId: 'art', folderId: 'old' }),
    }));
    expect(link).toHaveBeenCalledWith(expect.objectContaining({ driveFileId: 'art' }), expect.objectContaining({
      $set: expect.objectContaining({ orderNumber: 1560, stageNumber: 2 }),
    }), { upsert: true });
    const updates = save.mock.calls.map(([, update]) => update.$set).filter(Boolean);
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({ 'value.saveAsFileId': 'art' }),
      expect.objectContaining({ 'value.number': null, 'value.saveAsFileId': null }),
    ]));
    expect(drive.files.update).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
    if (previousFolder === undefined) delete process.env.DRIVE_DAILY_FOLDER_ID;
    else process.env.DRIVE_DAILY_FOLDER_ID = previousFolder;
    if (previousTemplate === undefined) delete process.env.DRIVE_TEMPLATE_FILE_ID;
    else process.env.DRIVE_TEMPLATE_FILE_ID = previousTemplate;
  }
});

test('catches up skipped Drive orders, preserves conflicts and creates the next unused blank', async () => {
  const env = { ...process.env };
  process.env.DRIVE_DAILY_FOLDER_ID = 'daily';
  process.env.DRIVE_TEMPLATE_FILE_ID = 'template';
  process.env.DRIVE_INTAKE_RECOVERY_FROM = '1561';
  const slot = { enabled: true };
  const files = [
    { id: 'historical', name: '1560 Earlier.cdr', parents: ['new'] },
    { id: 'first', name: '1561 First.cdr', parents: ['new'] },
    { id: 'second', name: '1562 Second.cdr', parents: ['old'] },
    { id: 'ambiguous-a', name: '1563 Customer A.cdr', parents: ['new'] },
    { id: 'ambiguous-b', name: '1563 Customer B.cdr', parents: ['old'] },
    { id: 'fourth', name: '1564 Fourth.cdr', parents: ['new'] },
    { id: 'manual-blank', name: '1565.cdr', parents: ['new'] },
    { id: 'high', name: '2027 Calendar.cdr', parents: ['new'] },
  ];
  const folder = (id, name) => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
  const drive = { files: {
    list: jest.fn(async ({ q }) => ({ data: { files: q.includes("'daily' in parents")
      ? [folder('new', '1 New Design'), folder('old', '2 Old Design')]
      : files.filter(file => q.includes(`'${file.parents[0]}' in parents`)) } })),
    get: jest.fn(async ({ fileId }) => ({ data: files.find(file => file.id === fileId) })),
    copy: jest.fn(async ({ requestBody }) => {
      const file = { id: 'new-blank', ...requestBody };
      files.push(file);
      return { data: file };
    }),
  } };
  const query = (value) => ({ lean: async () => value });
  const orders = [];
  const linked = [];
  let seq = 1564;
  getAuthorizedDriveClient.mockResolvedValue(drive);
  jest.spyOn(AppSetting, 'findOne').mockReturnValue(query({ value: slot }));
  jest.spyOn(AppSetting, 'findOneAndUpdate').mockReturnValue(query({ value: slot }));
  jest.spyOn(AppSetting, 'updateOne').mockResolvedValue({ matchedCount: 1 });
  jest.spyOn(Counter, 'findById').mockImplementation(() => query({ seq }));
  jest.spyOn(Counter, 'updateOne').mockImplementation(async (_filter, update) => { seq = Math.max(seq, update.$max.seq); });
  jest.spyOn(Counter, 'findByIdAndUpdate').mockImplementation(() => query({ seq: ++seq }));
  jest.spyOn(Orders, 'find').mockImplementation((filter) => ({
    ...query(filter.Order_Number ? orders.filter(order => filter.Order_Number.$in.includes(order.Order_Number)) : []),
    select: () => ({ limit: () => query([]) }),
  }));
  jest.spyOn(Orders, 'findOne').mockImplementation((filter) => ({
    ...query(orders.find(order => order.Order_Number === filter.Order_Number)),
    sort: () => query(orders.at(-1)),
  }));
  jest.spyOn(Orders, 'create').mockImplementation(async (order) => { orders.push(order); return order; });
  jest.spyOn(Customers, 'findOne').mockReturnValue(query({ Customer_uuid: 'placeholder' }));
  jest.spyOn(Links, 'find').mockImplementation(() => query(linked));
  jest.spyOn(Links, 'findOne').mockImplementation(({ driveFileId }) => query(linked.find(link => link.driveFileId === driveFileId)));
  jest.spyOn(Links, 'updateOne').mockImplementation(async ({ driveFileId }, { $set: { orderUuid } }) => { linked.push({ driveFileId, orderUuid }); });
  jest.spyOn(Activity, 'create').mockResolvedValue({});

  try {
    await tick();
    expect(orders.map(order => [order.Order_Number, order.stage])).toEqual([[1561, 'new_design'], [1562, 'old_design'], [1564, 'new_design']]);
    expect(slot.catchUpError).toBe('#1563 has multiple artworks');
    expect(drive.files.copy).toHaveBeenCalledTimes(1);
    expect(drive.files.copy).toHaveBeenCalledWith(expect.objectContaining({ requestBody: expect.objectContaining({ name: '1566.cdr' }) }));
    expect(files.find(file => file.id === 'manual-blank').name).toBe('1565.cdr');

    files.find(file => file.id === 'ambiguous-b').name = '1563 Customer B - Copy.cdr';
    files.push({ id: 'new-job', name: 'ORD-1567 New job.cdr', parents: ['old'] });
    await tick();
    expect(orders.map(order => order.Order_Number)).toEqual([1561, 1562, 1564, 1563, 1567]);
    expect(slot.catchUpError).toBe('');
    expect(seq).toBe(1567);
    expect(drive.files.copy).toHaveBeenCalledTimes(1);
  } finally {
    jest.restoreAllMocks();
    for (const key of ['DRIVE_DAILY_FOLDER_ID', 'DRIVE_TEMPLATE_FILE_ID', 'DRIVE_INTAKE_RECOVERY_FROM']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  }
});
