// Regression guard for the Dec 2026 core cleanup: removed modules must stay
// unmounted, and the lead enquiry helpers that used to live under Office AI
// must still be reachable from the Leads router.
const fs = require('fs');
const path = require('path');

const src = (p) => fs.readFileSync(path.join(__dirname, '../../src', p), 'utf8');
const exists = (p) => fs.existsSync(path.join(__dirname, '../../src', p));

describe('core cleanup removals', () => {
  const index = src('index.js');

  test.each([
    '/api/office-ai', 'routes/OfficeAI', 'routes/Flow"', 'initScheduler()',
    'initSocialPublishingScheduler', 'routes/SocialPosts', 'routes/SocialAnalytics',
  ])('index.js no longer mounts %s', (literal) => {
    expect(index.includes(literal)).toBe(false);
  });

  test.each([
    'routes/OfficeAI.js', 'services/officeAiService.js', 'routes/Flow.js',
    'services/flowEngineService.js', 'middleware/autoReply.js',
    'services/socialPublishingScheduler.js',
  ])('%s has been deleted', (file) => {
    expect(exists(file)).toBe(false);
  });

  test('retained schedulers are still started', () => {
    ['initTaskDigestScheduler', 'initProofFollowupScheduler', 'initAttendanceReminderScheduler']
      .forEach((name) => expect(index).toContain(name));
  });

  test('lead enquiry helpers moved to the Leads router, admin-only', () => {
    const leads = src('routes/Leads.js');
    expect(leads).toMatch(/router\.post\('\/ai\/parse-enquiry', requireAdmin/);
    expect(leads).toMatch(/router\.post\('\/ai\/prepare-quote', requireAdmin/);
  });

  test('shared Gemini helper is kept for order intake, bank entries and leads', () => {
    ['services/orderIntakeAiService.js', 'services/bankEntryAiService.js', 'services/leadAiService.js']
      .forEach((file) => expect(src(file)).toContain("require('./aiAssistService')"));
  });
});
