const { assertCanChange, hasPostedBill, fileHasNumber, ledgerFilter } = require('../../src/services/workflowCustomerAccountService');
test('temporary orders can be mapped without stage restriction, but posted bills are protected', () => {
 const actor = { userGroup: 'Office User' };
 for (const stage of ['new_design','old_design','hold','approval','ready_to_print','print','fitting','bind_packing','ready','delivered']) {
  expect(() => assertCanChange({isTemporary:true, stage}, actor)).not.toThrow();
 }
 expect(() => assertCanChange({isTemporary:true, invoiceTxnUuid:'invoice'}, actor)).toThrow(/posted invoice/);
 expect(() => assertCanChange({isTemporary:true, billStatus:'paid'}, {userGroup:'Admin User'})).toThrow(/posted invoice/);
 expect(() => assertCanChange({isTemporary:false}, actor)).toThrow(/admin or owner/);
 expect(() => assertCanChange({isTemporary:false, stage:'delivered'}, {userGroup:'Admin User'})).not.toThrow();
 expect(hasPostedBill({manualBillStatus:'paid'})).toBe(true);
});
test('number matching does not claim a different order or non-CDR', () => {
 expect(fileHasNumber('1490 - Customer.cdr',1490)).toBe(true);
 expect(fileHasNumber('14901 Customer.cdr',1490)).toBe(false);
 expect(fileHasNumber('1490 Customer.pdf',1490)).toBe(false);
 expect(ledgerFilter({Order_uuid:'id'}).Order_uuid).toBe('id');
});

test('unlinked designs keep their real board stage and use a stable draft identity', () => {
 const { folderStage, draftUuid } = require('../../src/services/workflowCustomerAccountService');
 const folders = ['1.New Design','2.Old Design','7.Approval','3.Hold','4.Ready2Print'];
 expect(folders.map(name => folderStage({name,parents:['daily']},'daily'))).toEqual(['new_design','old_design','approval','hold','ready_to_print']);
 expect(folderStage({name:'3.Hold',parents:['archive']},'daily')).toBeNull();
 expect(folderStage({name:'6.Printing',parents:['daily']},'daily')).toBeNull();
 expect(draftUuid('drive1')).toBe(draftUuid('drive1'));
 expect(draftUuid('drive1')).not.toBe(draftUuid('drive2'));
});
