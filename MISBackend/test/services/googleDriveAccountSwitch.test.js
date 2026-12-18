// Switching MIS to another Google account: the chooser is shown, the new
// account's email is saved, and the old account's tokens are never reused.
const mockAbout = jest.fn();
const mockGetToken = jest.fn();
const mockGenerateAuthUrl = jest.fn(() => 'https://accounts.example/auth');
jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        setCredentials: jest.fn(),
        getToken: mockGetToken,
        generateAuthUrl: mockGenerateAuthUrl,
      })),
    },
    oauth2: jest.fn(() => ({ userinfo: { get: jest.fn(async () => { throw new Error('no userinfo scope'); }) } })),
    drive: jest.fn(() => ({ about: { get: mockAbout } })),
  },
}));
const mockToken = { findOne: jest.fn(), findOneAndUpdate: jest.fn(async (_q, doc) => doc), updateOne: jest.fn(), deleteMany: jest.fn() };
jest.mock('../../src/repositories/googleDriveToken', () => mockToken);

const { getGoogleDriveAuthUrl, saveGoogleTokensFromCode } = require('../../src/services/googleDriveOAuthService');

const existing = { provider: 'google_drive', email: 'skgondia@example.com', refreshToken: 'old-refresh', accessToken: 'old-access', expiryDate: 1 };

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(process.env, { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REDIRECT_URI: 'https://x/cb' });
  mockToken.findOne.mockReturnValue({ lean: async () => existing });
});

test('the consent URL always shows the account chooser', () => {
  getGoogleDriveAuthUrl('s');
  expect(mockGenerateAuthUrl).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'consent select_account', access_type: 'offline' }));
});

test('a new account saves its own email and tokens', async () => {
  mockGetToken.mockResolvedValue({ tokens: { refresh_token: 'new-refresh', access_token: 'new-access', expiry_date: 5 } });
  mockAbout.mockResolvedValue({ data: { user: { emailAddress: 'owner@example.com' } } });
  const result = await saveGoogleTokensFromCode('code');
  expect(result).toEqual({ email: 'owner@example.com', connected: true });
  const saved = mockToken.findOneAndUpdate.mock.calls[0][1];
  expect(saved).toMatchObject({ email: 'owner@example.com', refreshToken: 'new-refresh', accessToken: 'new-access' });
});

test("a different account without a refresh token never borrows the old account's", async () => {
  mockGetToken.mockResolvedValue({ tokens: { access_token: 'new-access' } });
  mockAbout.mockResolvedValue({ data: { user: { emailAddress: 'owner@example.com' } } });
  await expect(saveGoogleTokensFromCode('code')).rejects.toThrow(/Refresh token not received/);
  expect(mockToken.findOneAndUpdate).not.toHaveBeenCalled();
});

test('the same account may keep its saved refresh token', async () => {
  mockGetToken.mockResolvedValue({ tokens: { access_token: 'new-access' } });
  mockAbout.mockResolvedValue({ data: { user: { emailAddress: 'SKGONDIA@example.com' } } });
  await saveGoogleTokensFromCode('code');
  expect(mockToken.findOneAndUpdate.mock.calls[0][1]).toMatchObject({ refreshToken: 'old-refresh' });
});
