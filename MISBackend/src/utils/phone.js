// One place for phone-number shapes. Before this, four copies disagreed
// (digits-only, "91"+whatever, 10-digit key, +E.164), so the same person was
// stored and matched in different forms across customers, users, contacts,
// messages and call logs.
//
//   normalizePhone(v)  digits only — for comparing values that are already in
//                      the same shape (kept for existing lookups).
//   toWhatsApp(v)      the number to send to: 12 digits with the 91 country
//                      code for an Indian mobile; other numbers as digits.
//   toPhoneKey(v)      the 10-digit national number for an Indian mobile —
//                      the identity key to match one person across records.
//                      Non-Indian numbers come back as their digits.

function normalizePhone(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function toPhoneKey(value) {
  const digits = normalizePhone(value);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function toWhatsApp(value) {
  const digits = normalizePhone(value);
  if (!digits) return '';
  // A 10-digit number is a national Indian number even when it happens to
  // start with 91 (e.g. 9123456789). The old helper returned anything that
  // started with "91" unchanged, so those mobiles were sent without a
  // country code and never delivered.
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

module.exports = { normalizePhone, toPhoneKey, toWhatsApp };
