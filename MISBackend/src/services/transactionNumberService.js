/**
 * The single allocator for Transaction_id. Every posting path goes through
 * allocate(); see sequenceAllocator.js for how numbers are reserved.
 */
const Transaction = require('../repositories/transaction');
const { createSequenceAllocator } = require('./sequenceAllocator');

module.exports = createSequenceAllocator({
  counterId: 'transaction_number',
  model: Transaction,
  field: 'Transaction_id',
});
