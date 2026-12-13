# MIS-Both — core cleanup report

Branch `refactor/mis-core-cleanup`, based on `011ed37` (the commit live in production today). **Not merged and not deployed.** It is waiting at the production approval gate.

No database records, collections, Google Drive files or Cloudinary assets were deleted, and none of the changes runs anything against the database at startup. Code was removed. Data was not.

## 1. Removed features

| Area | What was removed |
|---|---|
| Social media | The Overview, Create Post, Calendar, Content Library, Approval, Publishing Queue and Analytics screens. The `/api/social/{posts,calendar,assets,analytics,campaigns,overview}` routes. The publishing scheduler and publishing service. The LinkedIn, YouTube and TikTok providers and their OAuth. The post-publish methods on the Facebook and Instagram providers. The SocialPost, Campaign, Approval, MediaAsset, PublishJob and AnalyticsSnapshot models. `initSocialPublishingScheduler`. The YOUTUBE_*, LINKEDIN_* and TIKTOK_* entries in `.env.example`. |
| WhatsApp automation | Broadcast (BulkSender and its CSV/XLSX import). Auto Reply rules. Catalog chatbot sessions. Flow Builder and the keyword flow engine. WhatsApp Flow sending. The Analytics tab. The general scheduled-message queue: a 5-second poller that nothing in MIS fed. Stub endpoints for accounts, manual connect and embedded signup. The Flow, FlowSession, AutoReply, CatalogSession, CampaignMessageStatus and ScheduledMessage models. |
| AI | The Office AI panel (brief and ask), the Customer AI panel, the `/api/office-ai` router and `officeAiService`. |
| Legacy and unused | 27 API endpoints with no caller (listed in section 3). Four one-time migration endpoints, now offline scripts. Two buttons that ran migrations. Orphaned frontend files (`Components/common/Modal.jsx`, `utils/importParsers.js`). |

**Behaviour change to know about:** incoming WhatsApp messages that are not an order or customer command, an attendance message, a proof reply or a payment screenshot no longer get an automatic answer. That includes the generic "Thanks for your message" acknowledgement. If you want that reply, set it up in MetaBSP before deploying.

## 2. Retained (protected)

Every module the spec protects is unchanged in behaviour:

- **Orders workflow**, including the Android workflow app. The app is a WebView of `/workflow-app`, so it calls the same APIs as the web app.
- **Accounting and products/website**.
- **Employees/admin**, SOP and Operations.
- **PWA**.
- **WhatsApp transactional features**: inbox, history, templates, media, send-text/template/admin-alert, order and customer commands, design-proof replies, payment screenshots, delivery and read receipts, webhooks (`/webhook`, `/webhook/metabsp`, `/api/whatsapp/webhook`), the action log and health/status.
- **Schedules**: task digest, owner daily summary, proof follow-up, stuck-files digest, attendance reminders, payment reminders, print-sent sync, design intake and coverage, and the inbound-webhook retry.
- **AI kept**: order intake, bank entry recognition, lead classification, lead enquiry parse and quote (moved to `/api/leads/ai/*`, still admin-only and prepare-only), diary upload, OCR and ChatGPT diary. The shared Gemini call now lives in `services/aiAssistService.js`, with the same prompt, model and fallback.
- **Instagram connection**, kept as a minimal Facebook/Instagram connection on the Instagram connection screen, because Leads reads Instagram DMs. The Meta WhatsApp Cloud API code, the shared Graph utilities and the WhatsApp credentials were not touched.
- **UUIDs, users, user groups and permissions**: nothing changed them. No permission was granted anywhere. The removed social permission keys are simply no longer read.

## 3. Removed APIs

Endpoints went from 493 to 417. Removed or moved: 78. Added: 2 (the lead enquiry helpers, moved from Office AI).

| Method | Endpoint | Classification | Reason |
|---|---|---|---|
| GET | `/api/accounts/fix-opening-balance-uuid` | CONSOLIDATE | One-time migration; now scripts/one-time/fix-opening-balance-uuid.js (dry run by default). |
| GET | `/api/admin/legacy-transactions/financial-years` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/chatlist` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/customers/GetLinkedCustomerIds` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/dashboard/bank-book-summary` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/dashboard/cash-book-summary` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/dashboard/daily-cash-position` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/dashboard/stuck-orders` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/design-files/auto-intake/coverage` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/design-files/rename-print-file` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/design-files/unmatched` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/flows` | REMOVE | Flow Builder removed (automation moved to MetaBSP). |
| GET | `/api/flows` | REMOVE | Flow Builder removed (automation moved to MetaBSP). |
| PUT | `/api/flows/:id` | REMOVE | Flow Builder removed (automation moved to MetaBSP). |
| DELETE | `/api/flows/:id` | REMOVE | Flow Builder removed (automation moved to MetaBSP). |
| POST | `/api/flows/toggle/:id` | REMOVE | Flow Builder removed (automation moved to MetaBSP). |
| POST | `/api/note/addNote` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/office-ai/ask` | REMOVE | Office AI assistant removed. |
| GET | `/api/office-ai/brief` | REMOVE | Office AI assistant removed. |
| POST | `/api/office-ai/customer/parse` | CONSOLIDATE | Moved unchanged to POST /api/leads/ai/parse-enquiry (lead processing). |
| POST | `/api/office-ai/customer/quote` | CONSOLIDATE | Moved unchanged to POST /api/leads/ai/prepare-quote (lead processing). |
| GET | `/api/office-ai/status` | REMOVE | Office AI assistant removed. |
| GET | `/api/orders/CheckCustomer/:customerUuid` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/orders/CheckMultipleCustomers` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/all-data` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/allvendors` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/allvendors-raw` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/design-unassigned` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/orders/orders/:orderId/steps/:stepId/assign-vendor` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/reports/planning` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/orders/reports/vendor-missing` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/public-invoices/migrate` | CONSOLIDATE | One-time migration; now scripts/one-time/create-public-invoices.js. |
| POST | `/api/purchaseorder/backfill-dates` | CONSOLIDATE | One-time migration; now scripts/one-time/backfill-po-dates.js. |
| GET | `/api/reports/admin-options` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/social/accounts/platform-status` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/analytics` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/analytics/refresh` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/assets` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/assets` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/assets/:id` | REMOVE | Social media publishing module removed. |
| DELETE | `/api/social/assets/:id` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/calendar` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/campaigns` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/campaigns` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/overview` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/posts` | REMOVE | Social media publishing module removed. |
| DELETE | `/api/social/posts/:id` | REMOVE | Social media publishing module removed. |
| PATCH | `/api/social/posts/:id` | REMOVE | Social media publishing module removed. |
| GET | `/api/social/posts/:id` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/approve` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/cancel` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/publish` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/reject` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/retry` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/schedule` | REMOVE | Social media publishing module removed. |
| POST | `/api/social/posts/:id/submit` | REMOVE | Social media publishing module removed. |
| DELETE | `/api/sop/completions` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| POST | `/api/sop/seed` | CONSOLIDATE | Initial setup; now scripts/one-time/seed-sop-tasks.js. |
| GET | `/api/transaction/distinctPaymentModes` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/transaction/duplicate-events` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/usergroup/getGroup/:userGroup` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/users/GetLoggedInUser` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/users/getUserByName/:username` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/vendors/GetVendorList` | REMOVE | No caller in MIS, the Android workflow app (WebView of MIS) or the Windows file opener; superseded by current screens. |
| GET | `/api/whatsapp/accounts` | REMOVE | Stub account-management endpoints with no implementation or caller. |
| DELETE | `/api/whatsapp/accounts/:id` | REMOVE | Stub account-management endpoints with no implementation or caller. |
| GET | `/api/whatsapp/analytics` | REMOVE | WhatsApp analytics removed (moved to MetaBSP). |
| GET | `/api/whatsapp/auto-replies` | REMOVE | Auto replies removed (moved to MetaBSP). |
| POST | `/api/whatsapp/auto-reply` | REMOVE | Auto replies removed (moved to MetaBSP). |
| GET | `/api/whatsapp/auto-reply` | REMOVE | Auto replies removed (moved to MetaBSP). |
| GET | `/api/whatsapp/auto-reply-rules` | REMOVE | Auto replies removed (moved to MetaBSP). |
| DELETE | `/api/whatsapp/auto-reply/:id` | REMOVE | Auto replies removed (moved to MetaBSP). |
| PUT | `/api/whatsapp/auto-reply/:id` | REMOVE | Auto replies removed (moved to MetaBSP). |
| PATCH | `/api/whatsapp/auto-reply/:id/toggle` | REMOVE | Auto replies removed (moved to MetaBSP). |
| POST | `/api/whatsapp/embedded-signup/exchange-code` | REMOVE | Stub account-management endpoints with no implementation or caller. |
| POST | `/api/whatsapp/manual-connect` | REMOVE | Stub account-management endpoints with no implementation or caller. |
| POST | `/api/whatsapp/send-flow` | REMOVE | WhatsApp Flow sending removed (moved to MetaBSP). |

**Kept as protected maintenance.** These are switched off by default and admin-only:

- GET `/api/admin/legacy-transactions/audit`
- POST `/api/admin/legacy-transactions/cleanup-duplicates`
- GET `/api/admin/legacy-transactions/inspect/:sourceKey/:legacyId`
- POST `/api/admin/legacy-transactions/migrate`
- GET `/api/api-usage/database-integrity/audit`
- GET `/api/api-usage/database-integrity/history`
- GET `/api/api-usage/database-integrity/review/:category`
- POST `/api/api-usage/database-integrity/review/:category/resolve`
- GET `/api/api-usage/database-integrity/review/accounting-ledger-options`
- GET `/api/api-usage/database-integrity/review/item-options`
- GET `/api/api-usage/database-integrity/review/ledger-options`
- GET `/api/api-usage/database-integrity/review/party-ledger-options`
- POST `/api/api-usage/database-integrity/safe-fix`
- GET `/api/bank-statement/reconciliation-status`
- POST `/api/design-files/cleanup-print-folders`
- POST `/api/design-files/renumber`
- POST `/api/design-files/temp-orders`
- POST `/api/operations/seed`
- POST `/api/purchaseorder/backfill-postings`

`backfill-postings`, `renumber`, `cleanup-print-folders` and `temp-orders` were on the list of migrations to move offline. They are repeatable repairs, not finished migrations: each skips work already done, has a dry run, and covers problems that can come up again. Temporary orders, for example, are still created by the design flow. The DB could not be checked to prove they are no longer needed, so they stay. `operations/seed` stays because the Responsibilities screen uses it, and it only adds missing defaults.

**External dependencies kept:**

- GET `/api/contacts/:phone`
- PATCH `/api/contacts/:phone`
- GET `/api/gmail/callback`
- GET `/api/google-drive/callback`
- GET `/api/public-invoices`
- POST `/api/public-invoices`
- PATCH `/api/public-invoices/:shareToken/pdf`
- GET `/api/public-invoices/by-order/:orderNumber`
- GET `/api/public-invoices/p/:shareToken`
- POST `/api/public-invoices/receipt`
- POST `/api/public-invoices/statement`
- POST `/api/scheduler/send-digest`
- GET `/api/social/providers/:provider/callback`
- GET `/api/upi/public/:transactionRef`
- POST `/api/web-orders/webhook`
- POST `/api/whatsapp/send-admin-alert`
- GET `/api/whatsapp/test`
- GET `/api/whatsapp/webhook`
- POST `/api/whatsapp/webhook`
- GET `/webhook`
- POST `/webhook`
- GET `/webhook/metabsp`
- POST `/webhook/metabsp`

The full classification of every endpoint is in `docs/mis-feature-inventory.json`.

## 4. Consolidated pages

| Old path | Now goes to |
|---|---|
| `/customerReport` | `/reports/customers` |
| `/itemReport` | `/reports/items` |
| `/taskReport` | `/reports/tasks` |
| `/userReport` | `/reports/users` |
| `/allDelivery` | `/reports/delivery` |
| `/Attendance-Report` | `/attendance/report` |
| `/social/*` (old social screens) | `/social/accounts` (Instagram connection) |
| `/flow-builder` | `/whatsapp` |
| `/whatsapp/broadcast`, `/WhatsAppBroadcastPage` | `/whatsapp` |

The WhatsApp screen now has four tabs: Inbox, Templates, Message templates and Settings.

## 5. Database impact

- **No collection dropped and no record deleted or modified.** No migration runs on deploy.
- **No new collections.** The cluster is at 511 of 500 collections, and this branch creates none.
- Collections whose models were removed from code. Their data stays as history:
  - `socialposts`, `socialcampaigns`, `socialapprovals`, `socialmediaassets`, `socialpublishjobs`, `socialanalyticssnapshots`
  - `flows`, `flowsessions`, `autoreplies`, `catalogsessions`, `campaignmessagestatuses`, `scheduledmessages`
  
  Dropping any of them to get back under the collection cap needs separate approval and a backup first.
- The `social_accounts` collection is still used by the Instagram connection. Historical rows for LinkedIn, YouTube and TikTok still validate, because all five platform names are still accepted.
- One-time scripts in `MISBackend/scripts/one-time/`:
  - `fix-opening-balance-uuid.js`
  - `backfill-po-dates.js`
  - `create-public-invoices.js`
  - `seed-sop-tasks.js`
  
  Each one only reports unless run with `--apply`, and shows `alreadyComplete` so you can confirm it has already been done. Run them by hand only, after a backup.
- **Pending scheduled messages.** Run `node scripts/report-pending-scheduled-messages.js` before deploying. It is read-only and lists any general scheduled WhatsApp messages still waiting. Re-create any you still want in MetaBSP. After deploy MIS will not send them. The rows stay in the collection.

## 6. Dependencies

- **Frontend packages removed (10):** @mui/x-data-grid, bootstrap, react-bootstrap, react-floating-action-button, react-flow-renderer, reactflow, react-loading-skeleton, react-pdf, react-toastify, recharts. Frontend dependencies went from 30 to 20.
- **Backend packages removed (2):** `and` (an accidental install) and multer-storage-cloudinary. Backend dependencies went from 26 to 24.
- **Environment variables:** YOUTUBE_*, LINKEDIN_* and TIKTOK_* are no longer read and can be deleted from Render after deploy. SOCIAL_TOKEN_ENCRYPTION_KEY and META_REDIRECT_URI are still needed by the Instagram connection. I could not read Render's environment, so I did not check it for other stale values.
- **Startup jobs** went from 10 to 8. Removed: the general scheduled-message poller (every 5 seconds) and the social publishing scheduler.
- **Default-off toggles:** the four removed one-time endpoints were dropped from the list. The legacy page toggles stay; those paths are now redirects.

## 7. Testing

| Check | Result |
|---|---|
| Frontend unit tests (vitest) | 55 files, 426 tests passed |
| Frontend critical lint (the CI gate) | passed, 0 warnings |
| Frontend production build | passed |
| Backend syntax check | all files parse |
| Backend tests that don't need MongoDB | 98 suites, 997 tests passed |
| Backend tests that use in-memory MongoDB | could not run here (the MongoDB binary download is blocked). **Passed in GitHub CI** on PR #414, along with the full backend and frontend jobs. |
| Unused and undefined names in changed backend files | none introduced (compared against the base) |

No test was disabled or skipped. Tests for removed code were deleted along with the code. The regression tests added:

- `test/routes/coreCleanupRemovals.pure.test.js` checks that the removed modules stay unmounted and deleted, that the kept schedulers still start, that the lead enquiry helpers stay admin-only under Leads, and that the shared Gemini helper stays wired.
- `whatsappSendAuthorization.pure.test.js` now asserts that the removed WhatsApp endpoints are gone.
- `TeamFollowupHome.test.jsx` asserts that the Office AI and Customer AI tabs are gone.

**Found and fixed along the way:** `POST /api/purchaseorder/printing-invoice` used `Orders` without importing it. Saving a printing invoice against an order number would crash. That one line is fixed.

I did no write testing against a database. There is no staging environment or test DB here, and the spec forbids writes to the live database.

## 8. Performance, before and after

| Metric | Before (`011ed37`) | After |
|---|---|---|
| Frontend routes / redirects | 138 / 28 | 131 / 36 |
| Frontend source files / lines | 313 / 68,920 | 292 / 65,388 |
| JS chunks | 183 | 163 |
| Total JS (gzip) | 1,410 KB | 1,212 KB (−14%) |
| First-load JS (gzip) | 272 KB | 269 KB |
| Backend endpoints | 493 | 417 |
| Mongoose models | 73 | 61 |
| Backend source files / lines | 322 / 58,582 | 290 / 52,598 |
| Startup jobs | 10 | 8 (5-second DB poller gone) |

The whole diff: 137 files changed, about 11,400 lines removed.

## 9. Unresolved dependencies

1. **Database backup.** I could not take or verify one from here. Run `npm run backup:db` and check the restore (see `docs/DATABASE_BACKUP_RESTORE.md`) before deploying.
2. **Pending scheduled messages.** Run `scripts/report-pending-scheduled-messages.js` against production.
3. **Migration completion.** Run each `scripts/one-time/*.js` without `--apply` to confirm it reports `alreadyComplete: true`. I could not check this here.
4. **External callers I could not verify.** These endpoints are kept until someone confirms whether they are used:

| Method | Endpoint | Why it is kept |
|---|---|---|
| GET | `/api/attendance/getLastIn/:userName` | No MIS caller; may be used by an attendance device or MetaBSP. |
| POST | `/api/attendance/setAttendanceState` | No MIS caller; may be used by an attendance device or MetaBSP. |
| GET | `/api/contacts` | May be used by the public website. |
| GET | `/api/customer/by-number/:number` | No MIS caller; may be used by MetaBSP or another WhatsApp tool. |
| POST | `/api/diary/chatgpt-draft` | ChatGPT diary helper; no direct caller found, kept because ChatGPT diary is retained. |
| POST | `/api/enquiry/addEnquiry` | No MIS caller; the public website may post enquiries here. |
| POST | `/api/paymentfollowup/send-overdue-reminders` | No MIS caller; may be triggered by an external scheduler. |
| GET | `/api/public-invoices/by-transaction/:transactionUuid` | No MIS caller; may be used by shared invoice links. |
| DELETE | `/api/sanjusk/config/webhook-secret` | Configuration endpoint; may be used during SanjuSK setup. |

5. **Render environment.** It could not be read, so stale variables are not confirmed beyond the ones listed in section 6.
6. **Auto-reply replacement.** Decide whether MetaBSP should send the generic acknowledgement before deploying.

## 10. Deployment

- **Branch:** `refactor/mis-core-cleanup`
- **Commits:**
  - `f5b34d5` Remove social media module (keep Instagram connection for Leads)
  - `1a608c1` Move WhatsApp automation to MetaBSP: broadcast, auto-replies, flows, analytics
  - `349845f` Remove Office AI assistant and Customer AI insights panels
  - `e6964c0` Consolidate legacy pages; move one-time migrations offline; drop unused APIs
  - `bc34ff9` Remove unused packages; refresh page registry and stale texts
  - `5d7a7c5` Add feature and endpoint inventory for the core cleanup (audit)
  - `d1ef5ee` Add MIS core cleanup report
  - this report
- **PR:** https://github.com/mesanjusk/MIS-Both-/pull/414
- **Staging:** none is available. Vercel builds a preview of the frontend for the PR. The backend has no staging service on Render.
- **Before merging:**
  1. CI is green, including the MongoDB-backed suites. This is done.
  2. A verified backup exists.
  3. The pending-scheduled report has been run.
  4. The one-time scripts report complete.
  5. The owner gives explicit approval.
- **Rollback:**
  - Revert the merge commit on `main`, or redeploy `011ed37` on Render and Vercel.
  - No data migration runs, so rolling back the code restores the old behaviour completely.
  - The removed models' collections are untouched, so the old code finds its data as it left it.
