const mongoose = require('mongoose');

const Payment_modeSchema=new mongoose.Schema({
    Payment_mode_uuid: { type: String },
    Payment_name: { type: String, required: true },
 })

// Indexes for payment mode lookups
Payment_modeSchema.index({ Payment_name: 1 });
Payment_modeSchema.index({ Payment_mode_uuid: 1 });

 const { defineLookup } = require('./lookup');
// Stored in the shared `lookups` collection (was `payment_modes`).
 const Payment_mode = defineLookup('Payment_mode', 'payment_mode', Payment_modeSchema);

module.exports = Payment_mode;
