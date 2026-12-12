const { normalizePhone, toPhoneKey, toWhatsApp } = require('../../src/utils/phone');
const normalizeWhatsAppNumber = require('../../src/utils/normalizeNumber');

describe('utils/phone', () => {
  it('adds the country code to a 10-digit mobile that starts with 91', () => {
    // The old helper returned this unchanged, so WhatsApp never delivered it.
    expect(toWhatsApp('9123456789')).toBe('919123456789');
  });

  it('formats common Indian inputs to the same 12-digit number', () => {
    for (const input of ['9876543210', '+91 98765 43210', '919876543210', '09876543210', '98765-43210']) {
      expect(toWhatsApp(input)).toBe('919876543210');
    }
  });

  it('returns empty for empty or non-numeric input instead of a bare "91"', () => {
    expect(toWhatsApp('')).toBe('');
    expect(toWhatsApp(null)).toBe('');
    expect(toWhatsApp('abc')).toBe('');
  });

  it('leaves non-Indian international numbers as digits', () => {
    expect(toWhatsApp('+1 415 555 0100')).toBe('14155550100');
  });

  it('gives the same 10-digit key for every shape of one number', () => {
    for (const input of ['9876543210', '919876543210', '+91-98765-43210', '09876543210']) {
      expect(toPhoneKey(input)).toBe('9876543210');
    }
  });

  it('keeps digits-only normalizePhone for existing lookups', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('919876543210');
  });

  it('keeps the legacy normalizeNumber module as an alias of toWhatsApp', () => {
    expect(normalizeWhatsAppNumber('9123456789')).toBe('919123456789');
  });
});
