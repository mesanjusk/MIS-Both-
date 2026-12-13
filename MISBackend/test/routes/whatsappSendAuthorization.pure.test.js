const fs = require('fs');
const path = require('path');
const source = fs.readFileSync(path.join(__dirname, '../../src/routes/WhatsAppCloud.js'), 'utf8');

// Every manual sending endpoint must check staff rights before sending.
test.each([
  '/send-text', '/send-template', '/send-admin-alert',
  '/send-media', '/send-message', '/sanjusk/send-text', '/sanjusk/send-media',
])('%s enforces per-user send rights', (endpoint) => {
  const index = source.indexOf("'" + endpoint + "'");
  expect(index).toBeGreaterThan(0);
  const following = source.slice(index + endpoint.length + 2, index + endpoint.length + 140);
  expect(following).toMatch(/^\s*,\s*requireAuth\s*,\s*requireManualWhatsAppSend\b/);
});

// Broadcast analytics, auto-replies, WhatsApp Flow sending and the stub
// account-management endpoints moved to MetaBSP / were removed (Dec 2026).
test.each([
  "'/send-flow'", "'/auto-reply'", "'/auto-replies'", "'/auto-reply-rules'", "'/analytics'",
  "'/embedded-signup/exchange-code'", "'/manual-connect'", "'/accounts'",
])('%s is no longer registered', (literal) => {
  expect(source.includes(literal)).toBe(false);
});
