const { claimedName, blankName } = require('../../src/services/designIntakeService');
test('only a renamed CDR with the exact reserved number claims a slot', () => {
  expect(blankName(1501)).toBe('1501.cdr');
  expect(claimedName('1501 XYZ.cdr', 1501)).toBe('XYZ');
  expect(claimedName('1501 - XYZ.CDR', 1501)).toBe('XYZ');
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
