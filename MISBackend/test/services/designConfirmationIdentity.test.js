const { selectExistingOrder, confirmationUuid } = require('../../src/services/designConfirmationIdentity');
const temp = { Order_uuid: 'existing', Order_Number: 1490, isTemporary: true };
test('confirmation preserves legacy and automatic temporary order identities', () => {
 for (const order of [temp, {...temp, autoDesignIntake:true}]) {
  expect(selectExistingOrder({directOrders:[order]})).toBe(order);
  expect(selectExistingOrder({linkedOrder:order,link:{orderUuid:order.Order_uuid}})).toBe(order);
  expect(selectExistingOrder({numberedOrder:order,expectedOrderUuid:order.Order_uuid})).toBe(order);
 }
});
test('conflicting identities, stale links and confirmed orders cannot create another order', () => {
 expect(() => selectExistingOrder({directOrders:[temp],numberedOrder:{...temp,Order_uuid:'other',Order_Number:1491}})).toThrow(/conflicting/);
 expect(() => selectExistingOrder({link:{orderUuid:'missing'}})).toThrow(/missing/);
 expect(() => selectExistingOrder({expectedOrderUuid:'existing'})).toThrow(/changed/);
 expect(() => selectExistingOrder({linkedOrder:{...temp,isTemporary:false}})).toThrow(/already confirmed/);
 expect(() => selectExistingOrder({directOrders:[{...temp,autoDesignPendingCustomer:'customer'}]})).toThrow(/pending/);
 expect(selectExistingOrder({})).toBeNull();
 expect(confirmationUuid('file')).toBe(confirmationUuid('file'));
 expect(confirmationUuid('file')).not.toBe(confirmationUuid('other'));
});
