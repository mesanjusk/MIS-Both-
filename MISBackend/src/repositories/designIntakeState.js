const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: String, enabled: { type: Boolean, default: true },
  lease: String, leaseUntil: Date, number: Number, fileId: String, slotKey: String,
  lastCheckedAt: Date, error: String,
}, { timestamps: true });
module.exports = mongoose.model('DesignIntakeState', schema);
