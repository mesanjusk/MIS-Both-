# MIS System Automation Plan — what we have, what is missing

_Written 14 Dec 2026, from the code on `main`. This is a plan only; nothing in the code has changed yet._

## The goal

The MIS should **run the business by itself**: the system moves work forward,
assigns it, reminds people, and posts the accounts. People only **confirm,
approve or handle exceptions**. They do not have to remember what to do next,
re-type the same data, or press a button to make a routine job happen.

Each feature below is rated on that goal:

| Rating | Meaning |
|---|---|
| 🟢 **Automatic** | Happens without anyone pressing anything |
| 🟡 **Half-automatic** | The system does the work, but a person has to start it or approve every case |
| 🔴 **Manual** | A person has to remember it and do it |

---

## 1. What we already have

### 1.1 Orders and production
| Feature | Where | Rating |
|---|---|---|
| One list of order stages (enquiry → quoted → design → approval → print → fitting → packing → ready → delivered → paid) | `constants/orderStages.js` | 🟢 |
| Old stage names fixed when an order is next touched | `normalizeLegacyStage` | 🟢 |
| Designer task created when an order is made; post-design task when design is done | `orderLifecycleService.js` | 🟢 |
| Workflow templates: matching items get steps and the first step is assigned | `workflowTemplateService.js` | 🟢 |
| Task owner chosen from Operations responsibilities, with backups 1–4 and then escalation | `operationsService.js`, `operationsTaskService.js` | 🟢 |
| Customer gets a WhatsApp message when an order is delivered | `notifyDeliveredOrder` | 🟢 |
| Collection follow-up created after an invoice is posted | `orderCollectionService.js` | 🟢 |
| Vendor jobs (print and post-print) all go through one writer | `vendorJobService.js` | 🟢 |
| Moving orders between stages (drag-drop, bulk move, WhatsApp command) | `bulkOrderStageService.js`, `whatsappOrderCommandService.js` | 🟡 a person moves each stage |
| Order intake by AI (from a message to a draft order) | `orderIntakeAiService.js` | 🟡 admin only, reviewed each time |

### 1.2 Design files (Google Drive)
| Feature | Where | Rating |
|---|---|---|
| New `.cdr` artwork in the daily Drive folder becomes a numbered order | `designIntakeService.js` | 🟢 when `DRIVE_DAILY_FOLDER_ID` and `DRIVE_TEMPLATE_FILE_ID` are set |
| Daily check that every order has its design file, with repair of archived links | `designCoverageService.js` | 🟢 |
| Proofs sent to the printer by Gmail are picked up and linked to the order | `printSentService.js`, `printSentWhatsAppService.js` | 🟢 |
| Designer is nudged when a customer has not answered a proof in 24 h | `nudgeStalledProofs` | 🟢 |
| Customer reply to a proof is read as approved / changes wanted | `detectProofResponse` | 🟡 unclear replies need a person |
| Placeholder customer on auto-created orders | `designIntakeService.mapCustomer` | 🔴 a person maps the real customer |

### 1.3 Accounts
| Feature | Where | Rating |
|---|---|---|
| Double-entry posting with one number allocator | `accountingPostingService.js`, `transactionNumberService.js` | 🟢 |
| Ledger integrity audit at start-up | `ledgerIntegrityService.js` | 🟢 when `LEDGER_INTEGRITY_STARTUP_MODE` is set |
| Payment screenshot on WhatsApp read by AI into a receipt draft | `whatsappReceiptService.js`, `geminiOcrService.js` | 🟡 a person confirms |
| Bank statement lines recognised by AI | `bankEntryAiService.js` | 🟡 a person confirms each line |
| Diary photo upload and OCR | `DiaryDraft`, ChatGPT diary | 🟡 a person confirms |
| Outstanding, aging, trial balance, day book, ledgers, business reports | `Reports.js`, `businessReportsService.js` | 🟢 always up to date |
| UPI collect links and public invoice links | `UpiPayments.js`, `PublicInvoice.js` | 🟢 |
| Payment reminder to a customer | `POST /api/paymentfollowup/:id/send-reminder` | 🔴 a person presses Send |
| Overdue reminders to all customers | `POST /api/paymentfollowup/send-overdue-reminders` | 🔴 **the endpoint exists but nothing calls it** |

### 1.4 Staff, attendance and daily work
| Feature | Where | Rating |
|---|---|---|
| Morning and evening WhatsApp task digest to each person | `messageScheduler.js` | 🟢 |
| Owner summary and "stuck files" digest at 9 AM | `messageScheduler.js` | 🟢 |
| Daily jobs catch up if the server was asleep at the set time | `dailyScheduleService.js` + GitHub keep-alive every 12 min | 🟢 |
| Attendance by WhatsApp ("hi"/"start") and from the Sanjusk inbox | `whatsappAttendanceService.js`, `sanjuskAttendancePoller.js` | 🟢 staff start it |
| 8 AM "are you coming in?" prompt | `attendanceReminderScheduler.js` | 🔴 off by default, to save WhatsApp cost |
| SOP daily checklist, skip and handover | `sopService.js`, `routes/sop.js` | 🟡 |
| Operations daily task list | `POST /api/operations/daily-tasks/generate` | 🔴 **admin must press Generate every day** |
| Escalation when nobody owns a task | `operationsTaskService.js` | 🟡 shown on screen; nobody is told |

### 1.5 Leads, WhatsApp and website
| Feature | Where | Rating |
|---|---|---|
| WhatsApp inbox, templates, transactional sends, cost limits on automatic messages | `unifiedWhatsAppService.js`, `whatsappTemplateService.js` | 🟢 |
| Inbound webhook retry queue | `inboundWebhookQueue.js` | 🟢 |
| Lead list from WhatsApp, Instagram DMs, calls and VCF import, with AI classification | `unifiedLeadService.js`, `leadAiService.js` | 🟡 classify is a button |
| AI enquiry parse and quote draft | `/api/leads/ai/parse-enquiry`, `/prepare-quote` | 🟡 admin only |
| Customer WhatsApp commands (status, balance) | `whatsappCustomerCommandService.js` | 🟢 |
| Website orders arrive by signed webhook | `routes/WebsiteOrders.js` | 🟡 they wait in a review list; a person makes the MIS order |

### 1.6 Stock and purchase
| Feature | Where | Rating |
|---|---|---|
| Stock on hand from opening stock + movements | `inventoryService.js` | 🟢 |
| Reorder level on items | `addItem.jsx`, `inventoryService.js` | 🔴 **stored and shown, but nothing acts on it** |
| Purchase orders and printing invoices | `routes/PurchaseOrder.js` | 🔴 made by hand |

### 1.7 Platform
JWT auth, roles and permissions, feature toggles, rate limiting, API usage
report, socket updates, PWA, Android workflow app (`tools/workflow-android`),
Windows local-file opener (`tools/windows`), backup runbook, CI tests.

---

## 2. What is missing (to reach "system-based, not human-based")

Ordered by how much daily human effort each one removes.

### Priority 1 — Quick wins (switch on what already exists)
| # | Gap | What to build | Effort |
|---|---|---|---|
| 1 | Operations daily tasks need a button press | Add `operations.daily_tasks` to the daily jobs list at 7:30 AM, using the same catch-up scheduler | Small |
| 2 | Overdue payment reminders are never sent | Add a daily job (for example 11 AM) that calls the existing overdue-reminder logic. Keep the cooldown, add a weekly limit per customer and a "do not remind" flag | Small |
| 3 | Escalated tasks are only visible on screen | When a task reaches "escalated", send one WhatsApp to the owner or manager, and put it in the 9 AM owner summary | Small |
| 4 | Lead classification is a button | Classify every new lead automatically when it arrives; keep the button for re-runs | Small |

### Priority 2 — Remove the most common manual steps
| # | Gap | What to build | Effort |
|---|---|---|---|
| 5 | Orders move stage only when a person moves them | Event rules: proof approved → `ready_to_print`; print job done by vendor → `fitting`; all workflow steps done → `ready`; invoice fully paid → `paid`. Use one service (`orderLifecycleService.updateOrderStage`) for every move | Medium |
| 6 | Customer not told at each step | Template messages on chosen stages (design ready, printing started, ready for pickup), off/on per stage in Settings, with the existing cost limits | Small–Medium |
| 7 | Invoice made by hand at delivery | When an order reaches `delivered`, post the invoice from the order's items and rates, send the public invoice link and UPI link on WhatsApp, then the collection follow-up starts by itself | Medium |
| 8 | Website orders wait in a review list | Auto-create the MIS order when the customer is matched by phone and the items are known; send only unclear cases to review | Medium |
| 9 | Design intake orders have a placeholder customer | Match the customer from the file name hint and recent WhatsApp chats; ask a person only when there is no single match | Medium |
| 10 | Payment screenshots and bank lines need a click each | Auto-confirm when the amount, date and party match an open invoice with high confidence; send the rest to a review queue | Medium |

### Priority 3 — Planning and stock
| # | Gap | What to build | Effort |
|---|---|---|---|
| 11 | Reorder level does nothing | Daily check: items below reorder level → WhatsApp alert and a draft purchase order to the preferred vendor | Medium |
| 12 | Vendor jobs are not chased | Expected-by date on each vendor job; daily reminder to the vendor and owner when late | Small–Medium |
| 13 | Due dates and load | Delivery date on each order, "at risk" flag when the remaining steps cannot finish in time, shown in the owner summary | Medium |

### Priority 4 — Watching the system itself
| # | Gap | What to build | Effort |
|---|---|---|---|
| 14 | Nobody sees when an automatic job fails | A "System health" page: last run of every scheduled job, failures, webhook queue size, WhatsApp health; a WhatsApp alert to the owner when a job fails twice | Small–Medium |
| 15 | Daily ledger check only at start-up | Run the ledger integrity audit (read-only) every night and put the result in the owner summary | Small |
| 16 | Every automatic action should be traceable | One "automation log": what the system did, to which order or customer, and why. Lets a person undo a wrong automatic action | Medium |

---

## 3. What to remove or clean up

| # | Item | Why |
|---|---|---|
| R1 | Old report routes `/allTransaction`, `/allTransaction1`–`5`, `/allTransaction4D` and their pages | Already switched off by feature toggles; replaced by `/reports/*` |
| R2 | `/paymentReport` and `/priorityReport` pages | Check whether `/reports/payments` and the order board cover them; if so, redirect and remove |
| R3 | Redirect-only routes: `/addOrder`, `/flow-builder`, `/WhatsAppHome`, `/whatsapp/broadcast`, `/whatsapp/send`, `/whatsapp-cloud` | They only point elsewhere now; remove once no traffic shows in the API usage report |
| R4 | Social services other than the Instagram connection (Social Accounts page stays, as Leads uses it) | Social publishing was removed |
| R5 | One-time repairs inside `index.js` (opening balance UUID fix, shadow party repair, staff mapping repair, bank statement repair) | Move to `scripts/one-time/` like the other migrations; keep start-up short and safe |
| R6 | Eight audit and report files in the project root | Move to `docs/archive/`; keep this plan and one current status file |
| R7 | `/Attendance-Report`, `/customerReport` and other aliases | Remove once the redirects show no traffic in the API usage report |

Check each one in the API usage report (`/reports/api-performance`) before deleting.

---

## 4. Still needs a person (outside the code)
From `docs/AUDIT_REMEDIATION_2026-09-15.md`:
1. Rotate the exposed MongoDB credential.
2. Confirm backups run, and create the production indexes (auto-index is off).
3. Decide on multi-tenant isolation only if other businesses will use the MIS.

---

## 5. Suggested order of work

| Step | Contents | Result |
|---|---|---|
| 1 | Gaps 1–4, 14, 15 | Daily routine runs by itself; failures are visible |
| 2 | Gaps 5, 6, 7 | Orders move, inform customers and bill themselves |
| 3 | Gaps 8, 9, 10 | Fewer things to type or confirm |
| 4 | Gaps 11, 12, 13, 16 | Stock, vendors and deadlines watched by the system |
| Anytime | Clean-up R1–R7 | Smaller, simpler app |

### Rules for every automatic feature
- **Can be switched off** in Settings, one switch per automation.
- **Never sends the same message twice**: use the existing day-run record and cooldowns.
- **Respects WhatsApp cost**: goes through `unifiedWhatsAppService` and its limits.
- **Asks a person only when unsure**: a high-confidence match is done automatically, anything else goes to one review list.
- **Logged**: every automatic action is written to the automation log.
- **Tested**: each rule gets a test in `MISBackend/test`.
