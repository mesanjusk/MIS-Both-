// The connected Drive account's email is filled in from Drive when it was never saved.
const mockAbout = jest.fn();
jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        setCredentials: jest.fn(),
        refreshAccessToken: jest.fn(async () => ({ credentials: { access_token: 'at', expiry_date: Date.now() + 3600e3 } })),
      })),
    },
    drive: jest.fn(() => ({ about: { get: mockAbout } })),
  },
}));
const mockToken = { findOne: jest.fn(), updateOne: jest.fn(async () => ({})), deleteMany: jest.fn() };
jest.mock('../../src/repositories/googleDriveToken', () => mockToken);

const { getGoogleDriveConnectionStatus } = require('../../src/services/googleDriveOAuthService');

const doc = (fields) => {
  const d = { provider: 'google_drive', refreshToken: 'rt', save: jest.fn(async () => d), ...fields };
  return d;
};

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(process.env, { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REDIRECT_URI: 'https://x/cb' });
});

test('reads and saves the account email when it was not recorded', async () => {
  const saved = doc({ email: null });
  mockToken.findOne.mockImplementation(() => {
    const p = Promise.resolve(saved);
    p.lean = async () => ({ ...saved });
    return p;
  });
  mockAbout.mockResolvedValue({ data: { user: { emailAddress: 'studio@example.com' } } });
  const status = await getGoogleDriveConnectionStatus();
  expect(status.email).toBe('studio@example.com');
  expect(mockAbout).toHaveBeenCalledWith({ fields: 'user(emailAddress)' });
  expect(mockToken.updateOne).toHaveBeenCalledWith({ provider: 'google_drive' }, { $set: { email: 'studio@example.com' } });
});

test('keeps a recorded email without asking Drive', async () => {
  mockToken.findOne.mockReturnValue({ lean: async () => doc({ email: 'saved@example.com' }) });
  const status = await getGoogleDriveConnectionStatus();
  expect(status.email).toBe('saved@example.com');
  expect(mockAbout).not.toHaveBeenCalled();
});

test('a failed lookup leaves the email empty and does not throw', async () => {
  const saved = doc({ email: null });
  mockToken.findOne.mockImplementation(() => {
    const p = Promise.resolve(saved);
    p.lean = async () => ({ ...saved });
    return p;
  });
  mockAbout.mockRejectedValue(new Error('boom'));
  const status = await getGoogleDriveConnectionStatus();
  expect(status.connected).toBe(true);
  expect(status.email).toBeNull();
  expect(mockToken.updateOne).not.toHaveBeenCalled();
});
