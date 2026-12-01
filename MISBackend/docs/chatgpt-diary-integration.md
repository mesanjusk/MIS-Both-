# ChatGPT diary upload — integration handoff

This is the **draft ingestion API**, not a deployed ChatGPT plugin.

## Existing workflow

The dashboard's `/accounts/diary-upload` page and `/api/diary/upload-csv` already create DiaryDraft documents. Confirming a diary is a separate action. The ChatGPT integration must only create a draft, never call confirmation, ledger posting, or account mutation tools.

## Draft endpoint

`POST /api/diary/chatgpt-draft` (existing MIS JWT authentication; admin or owner only).

Example body (illustrative only):

```json
{
  "date": "2026-09-21",
  "opening_balance": 5000,
  "entries": [
    {"party":"Customer A","amount":1200.50,"direction":"in","book":"cash"},
    {"party":"Supplier B","amount":350,"direction":"out","book":"bank","mode":"bank"}
  ]
}
```

Optional row fields: time, mode, checked, notes. Optional closing_balance.
The existing schema defaults unspecified balances to zero; ChatGPT should not invent a balance. Review missing/uncertain balances in MIS. Send one printed calendar date per request. Retain separate legitimate rows even if amounts repeat. If the date, book, direction or amount is unreadable, do not fabricate values.

201: saved draft, UUID and counts. 400: invalid input. 401/403: authentication/authorization error. 409: a diary already exists for this date; do not retry by overwriting. The stable diary UUID guards concurrent ChatGPT uploads through the unique UUID index; the legacy manual upload/create routes are unchanged and do not share a date-level lock.

## Remaining work

* Connect a remote MCP server with a user-authenticated OAuth flow (authorization code + PKCE); never put a shared MIS login token, password or API key into chat or a public plugin. Validate issuer, audience, expiry, scope and user identity on the server.
* Expose only one draft-create tool, scoped to this endpoint. Do not expose existing confirmation or unrestricted transaction routes. Do not mark the tool read-only or suppress ChatGPT's own permission prompts.
* Configure the live backend, install the private plugin, verify web/mobile availability, test with a non-production diary and confirm that no accounting transaction exists before dashboard confirmation.
* Review balance defaults and concurrent legacy uploads before production rollout.

Validation unit tests: `npm --prefix MISBackend test -- --runInBand chatgptDiaryInput.test.js`. Run integration tests against a separate test database before merging.
