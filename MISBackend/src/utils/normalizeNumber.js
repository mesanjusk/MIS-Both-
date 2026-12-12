// Kept so existing `require('../utils/normalizeNumber')` callers keep working.
// The logic lives in utils/phone.js (toWhatsApp).
const { toWhatsApp } = require('./phone');

module.exports = toWhatsApp;
