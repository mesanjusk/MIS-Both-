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
