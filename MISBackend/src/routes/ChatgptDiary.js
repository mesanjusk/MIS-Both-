const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { requireAuth, resolveSession } = require('../middleware/auth');
const { requireAdminOrOwner } = require('../middleware/authorize');
const { createRateLimiter } = require('../middleware/rateLimit');
const { createState, consumeState } = require('../services/oauthStateService');
const { tierFor } = require('../utils/roleHierarchy');
const { saveChatgptDraft } = require('./DiaryDraft');

// The server uses the existing MIS session for consent. MCP tokens are signed
// with a domain-separated key and are never accepted by the normal MIS API.
const ISSUER = 'https://mis-both-p4e5.onrender.com';
const RESOURCE = ISSUER + '/api/chatgpt/mcp';
const METADATA = ISSUER + '/.well-known/oauth-protected-resource/api/chatgpt/mcp';
const CLIENT = 'https://chatgpt.com/oauth/client.json';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const DASHBOARD = 'https://dash.sanjusk.in';
const SCOPE = 'diary:draft:create';
const CODE_PURPOSE = 'chatgpt_diary_code_v1';
const ttl = 7 * 24 * 60 * 60;
const router = express.Router();
const limiter = createRateLimiter({ windowMs: 60000, maxRequests: 30 });
const noStore = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
const key = () => {
  if (!process.env.ACCESS_TOKEN_SECRET) throw new Error('MIS signing key missing');
  return crypto.createHmac('sha256', process.env.ACCESS_TOKEN_SECRET)
    .update('skmis-chatgpt-diary-v1').digest();
};
const authRequest = z.object({
  client_id: z.literal(CLIENT), redirect_uri: z.literal(REDIRECT),
  response_type: z.literal('code'), code_challenge_method: z.literal('S256'),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  state: z.string().min(1).max(2048),
  scope: z.literal(SCOPE).optional(),
  resource: z.literal(RESOURCE),
}).strip();
const tokenRequest = z.object({
  grant_type: z.literal('authorization_code'),
  client_id: z.literal(CLIENT), redirect_uri: z.literal(REDIRECT),
  code: z.string().regex(/^u1\.[A-Za-z0-9_-]{1,80}\.[A-Za-z0-9_-]{43}$/),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  resource: z.literal(RESOURCE),
}).strip();
const challenge = (v) => crypto.createHash('sha256').update(v).digest('base64url');
const protectedMetadata = () => ({
  resource: RESOURCE, authorization_servers: [ISSUER],
  scopes_supported: [SCOPE], bearer_methods_supported: ['header'],
});
const authorizationMetadata = () => ({
  issuer: ISSUER, authorization_endpoint: ISSUER + '/api/chatgpt/authorize',
  token_endpoint: ISSUER + '/api/chatgpt/token',
  response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
  code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [SCOPE], client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});
router.get('/authorize', limiter, noStore, (req, res) => {
  const p = authRequest.safeParse(req.query);
  if (!p.success) return res.status(400).send('Invalid ChatGPT authorization request.');
  const url = new URL('/accounts/chatgpt-connect', DASHBOARD);
  for (const [k, v] of Object.entries(p.data)) if (v !== undefined) url.searchParams.set(k, v);
  return res.redirect(303, url.href);
});
router.post('/consent', limiter, noStore, requireAuth, requireAdminOrOwner, async (req, res) => {
  const p = authRequest.safeParse(req.body);
  if (!p.success) return res.status(400).json({ message: 'Invalid authorization request.' });
  if (req._permissions?.canViewAccounts === false) return res.status(403).json({ message: 'Accounts access denied.' });
  try {
    const code = await createState({ purpose: CODE_PURPOSE, user: req.user,
      meta: { challenge: p.data.code_challenge, sessionVersion: Number(req.user.sv || 0) } });
    const target = new URL(REDIRECT);
    target.searchParams.set('code', code);
    target.searchParams.set('state', p.data.state);
    target.searchParams.set('iss', ISSUER);
    return res.json({ redirect_url: target.href });
  } catch {
    return res.status(500).json({ message: 'Could not authorize ChatGPT.' });
  }
});
router.post('/token', limiter, noStore, async (req, res) => {
  const p = tokenRequest.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'invalid_request' });
  try {
    const saved = await consumeState(p.data.code, CODE_PURPOSE);
    if (!saved || saved.meta?.challenge !== challenge(p.data.code_verifier)) {
      return res.status(400).json({ error: 'invalid_grant' });
    }
    const session = await resolveSession({ id: saved.user_id, sv: saved.meta.sessionVersion }, req);
    if (tierFor(session.userGroup) < 4 || req._permissions?.canViewAccounts === false) {
      return res.status(400).json({ error: 'invalid_grant' });
    }
    const access = jwt.sign({ id: session.id, sv: saved.meta.sessionVersion, scope: SCOPE },
      key(), { algorithm: 'HS256', issuer: ISSUER, audience: RESOURCE, expiresIn: ttl });
    return res.json({ access_token: access, token_type: 'Bearer', expires_in: ttl, scope: SCOPE });
  } catch {
    return res.status(400).json({ error: 'invalid_grant' });
  }
});

const tool = {
  name: 'upload_diary_draft', title: 'Upload diary draft to SK MIS',
  description: 'Create an unconfirmed diary draft only. Use the printed diary date. Separate top cash and bottom bank entries. Never guess unreadable required fields. Do not send opening or closing balances as transactions. A 409 means the date already exists and must be reviewed in MIS. Never post or confirm accounts.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['date', 'entries'],
    properties: {
      date: { type: 'string', description: 'Printed diary date, YYYY-MM-DD' },
      opening_balance: { type: 'number', description: 'Only if explicitly recorded' },
      closing_balance: { type: 'number', description: 'Only if explicitly recorded' },
      entries: { type: 'array', minItems: 1, maxItems: 500, items: {
        type: 'object', additionalProperties: false, required: ['party','amount','direction','book'],
        properties: {
          time: { type: 'string' }, party: { type: 'string' },
          amount: { type: 'number', exclusiveMinimum: 0 },
          direction: { enum: ['in','out'] }, book: { enum: ['cash','bank'] },
          mode: { enum: ['cash','bank','cheque','upi','neft'] },
          checked: { type: 'boolean' }, notes: { type: 'string' },
        },
      }},
    },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  securitySchemes: [{ type: 'oauth2', scopes: [SCOPE] }],
  _meta: { securitySchemes: [{ type: 'oauth2', scopes: [SCOPE] }] },
};
function unauthorized(res) {
  return res.set('WWW-Authenticate', 'Bearer resource_metadata="' + METADATA + '", scope="' + SCOPE + '"')
    .status(401).json({ error: 'invalid_token' });
}
async function authenticateMcp(req) {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new Error('Missing token');
  const p = jwt.verify(token, key(), { algorithms: ['HS256'], issuer: ISSUER, audience: RESOURCE });
  if (p.scope !== SCOPE || !p.exp) throw new Error('Invalid scope');
  const session = await resolveSession(p, req);
  if (tierFor(session.userGroup) < 4 || req._permissions?.canViewAccounts === false) throw new Error('Access denied');
  return session;
}
router.get('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').end());
router.delete('/mcp', (_req, res) => res.status(405).set('Allow', 'POST').end());
router.post('/mcp', limiter, noStore, async (req, res) => {
  // Public discovery contains no private data. Authenticate every write.
  if (req.headers.origin && req.headers.origin !== 'https://chatgpt.com') return res.status(403).end();
  const b = req.body;
  if (!b || b.jsonrpc !== '2.0' || Array.isArray(b) || typeof b.method !== 'string') {
    return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
  }
  if (b.id === undefined) return res.status(202).end();
  const reply = (result) => res.json({ jsonrpc: '2.0', id: b.id, result });
  const error = (code, message) => res.json({ jsonrpc: '2.0', id: b.id, error: { code, message } });
  switch (b.method) {
    case 'initialize': {
      const versions = ['2025-03-26','2025-06-18','2025-11-25'];
      return reply({ protocolVersion: versions.includes(b.params?.protocolVersion) ? b.params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} }, serverInfo: { name: 'sk-mis-diary-upload', version: '1.0.0' } });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: [tool] });
    case 'tools/call': {
      if (b.params?.name !== tool.name) return error(-32602, 'Unknown tool');
      let user;
      try { user = await authenticateMcp(req); } catch { return unauthorized(res); }
      req.user = user;
      // Reuse the same draft-only handler, without minting or forwarding a
      // full-access MIS token. Capture its small result as MCP tool content.
      let status = 200;
      const response = {
        status(n) { status = n; return this; },
        json(data) {
          return reply({ content: [{ type: 'text', text: JSON.stringify(data) }],
            structuredContent: data, isError: status >= 400 });
        },
      };
      return saveChatgptDraft({ user, body: b.params?.arguments }, response);
    }
    default: return error(-32601, 'Method not found');
  }
});
module.exports = { router, protectedMetadata, authorizationMetadata, authRequest, tokenRequest, challenge, tool };
