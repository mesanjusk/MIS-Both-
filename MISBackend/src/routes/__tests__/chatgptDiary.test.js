const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

jest.mock('../../middleware/auth', () => ({
  requireAuth: (req, res, next) => {
    if (req.headers.authorization !== 'Bearer dashboard-session') return res.sendStatus(401);
    req.user = { id: 'owner-id', userName: 'Owner', userGroup: 'owner', sv: 3 };
    next();
  },
  resolveSession: jest.fn(async (p) => ({ ...p, userGroup: 'owner', userName: 'Owner' })),
}));
jest.mock('../../services/oauthStateService', () => ({
  createState: jest.fn(async () => 'u1.b3duZXI.' + 'x'.repeat(43)),
  consumeState: jest.fn(),
}));
jest.mock('../DiaryDraft', () => ({
  saveChatgptDraft: jest.fn(async (req, res) => res.status(201).json({ success: true, status: 'draft', date: req.body.date })),
}));
const { router, protectedMetadata, authorizationMetadata, challenge } = require('../ChatgptDiary');
const { createState, consumeState } = require('../../services/oauthStateService');
const { resolveSession } = require('../../middleware/auth');
const { saveChatgptDraft } = require('../DiaryDraft');
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use('/api/chatgpt', router);
const issuer = 'https://mis-both-p4e5.onrender.com';
const resource = issuer + '/api/chatgpt/mcp';
const client = 'https://chatgpt.com/oauth/client.json';
const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
const verifier = 'a'.repeat(43);
const code = 'u1.b3duZXI.' + 'x'.repeat(43);
const params = { client_id: client, redirect_uri: redirect, response_type: 'code', code_challenge_method: 'S256',
  code_challenge: challenge(verifier), state: 'state1', scope: 'diary:draft:create', resource };
const exchange = { client_id: client, redirect_uri: redirect, grant_type: 'authorization_code', resource, code, code_verifier: verifier };
const rpc = (method, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params });
const mcp = (method, params) => request(app).post('/api/chatgpt/mcp').send(rpc(method, params));
const call = () => mcp('tools/call', { name: 'upload_diary_draft', arguments: { date: '2026-09-21' } });
const originalSecret = process.env.ACCESS_TOKEN_SECRET;
beforeAll(() => { process.env.ACCESS_TOKEN_SECRET = 'test-secret-not-production'; });
afterAll(() => { if (originalSecret === undefined) delete process.env.ACCESS_TOKEN_SECRET; else process.env.ACCESS_TOKEN_SECRET = originalSecret; });
beforeEach(() => { jest.clearAllMocks(); });

test('advertises the same issuer, scoped resource and PKCE S256', () => {
  expect(protectedMetadata().resource).toBe(resource);
  expect(authorizationMetadata().issuer).toBe(issuer);
  expect(authorizationMetadata().code_challenge_methods_supported).toEqual(['S256']);
});
test('rejects arbitrary callback and client before redirecting', async () => {
  await request(app).get('/api/chatgpt/authorize').query({ ...params, redirect_uri: 'https://evil.example' }).expect(400);
  await request(app).get('/api/chatgpt/authorize').query({ ...params, client_id: 'evil' }).expect(400);
  const res = await request(app).get('/api/chatgpt/authorize').query(params).expect(303);
  expect(res.headers.location).toMatch(/^https:\/\/dash\.sanjusk\.in\/accounts\/chatgpt-connect\?/);
});
test('requires existing authenticated dashboard consent', async () => {
  await request(app).post('/api/chatgpt/consent').send(params).expect(401);
  expect(createState).not.toHaveBeenCalled();
  const res = await request(app).post('/api/chatgpt/consent').set('Authorization', 'Bearer dashboard-session').send(params).expect(200);
  expect(new URL(res.body.redirect_url).searchParams.get('iss')).toBe(issuer);
  expect(new URL(res.body.redirect_url).searchParams.get('state')).toBe('state1');
});
test('rejects bad verifier and reused code', async () => {
  consumeState.mockResolvedValueOnce({ user_id: 'owner-id', meta: { challenge: challenge(verifier), sessionVersion: 3 } });
  await request(app).post('/api/chatgpt/token').send({ ...exchange, code_verifier: 'b'.repeat(43) }).expect(400);
  consumeState.mockResolvedValueOnce(null);
  await request(app).post('/api/chatgpt/token').send(exchange).expect(400);
});
test('discovery only exposes draft tool; unauthenticated calls never save', async () => {
  const list = await mcp('tools/list').expect(200);
  expect(list.body.result.tools.map(t => t.name)).toEqual(['upload_diary_draft']);
  await call().expect(401);
  expect(saveChatgptDraft).not.toHaveBeenCalled();
});
test('scoped access token can save draft but cannot be used as MIS JWT', async () => {
  consumeState.mockResolvedValueOnce({ user_id: 'owner-id', meta: { challenge: challenge(verifier), sessionVersion: 3 } });
  const result = await request(app).post('/api/chatgpt/token').send(exchange).expect(200);
  const token = result.body.access_token;
  expect(() => jwt.verify(token, process.env.ACCESS_TOKEN_SECRET)).toThrow();
  const upload = await call().set('Authorization', 'Bearer ' + token).expect(200);
  expect(upload.body.result.structuredContent.status).toBe('draft');
  expect(saveChatgptDraft).toHaveBeenCalledTimes(1);
  resolveSession.mockResolvedValueOnce({ id: 'owner-id', userGroup: 'manager' });
  await call().set('Authorization', 'Bearer ' + token).expect(401);
  expect(saveChatgptDraft).toHaveBeenCalledTimes(1);
});
test('ordinary MIS admin JWT cannot be used on MCP endpoint', async () => {
  const token = jwt.sign({ id: 'owner-id', scope: 'diary:draft:create' }, process.env.ACCESS_TOKEN_SECRET, { issuer, audience: resource, expiresIn: 100 });
  await call().set('Authorization', 'Bearer ' + token).expect(401);
  expect(saveChatgptDraft).not.toHaveBeenCalled();
});
