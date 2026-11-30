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
