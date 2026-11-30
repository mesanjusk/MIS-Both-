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

test('allocator excludes numbers already present in the design folder', () => {
 const { occupiedNumbers } = require('../../src/services/designIntakeService');
 expect([...occupiedNumbers([{name:'1490.cdr'},{name:'1490 Meshram Wedding Invitation.cdr'},{name:'1491 - Sharma.CDR'},{name:'Master.cdr'},{name:'1492.xlsx'}])]).toEqual([1490,1491]);
});
