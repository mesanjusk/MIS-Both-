const SocialProvider = require('./SocialProvider');
const { graphGet } = require('./metaGraphClient');
const { decryptToken } = require('../socialTokenCrypto');
const AppError = require('../../../utils/AppError');

// Instagram professional (business/creator) account connection, used by Leads
// to read Instagram DMs. Publishing was removed in the Dec 2026 core cleanup.
class MetaInstagramProvider extends SocialProvider {
  constructor() {
    super('instagram');
  }

  isConfigured() {
    return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
  }

  _token(account) {
    const token = decryptToken(account.accessTokenEncrypted);
    if (!token) throw new AppError('Instagram account is not connected (no access token on file)', 400);
    return token;
  }

  async validateConnection(account) {
    try {
      const data = await graphGet(account.platformAccountId, { fields: 'id,username' }, this._token(account));
      account.status = 'CONNECTED';
      account.lastValidatedAt = new Date();
      account.lastError = null;
      account.username = data.username || account.username;
      await account.save();
      return { connected: true, account: account.toSafeJSON() };
    } catch (error) {
      account.status = error.errorClass === 'RECONNECT_REQUIRED' ? 'RECONNECT_REQUIRED' : 'ERROR';
      account.lastError = error.message;
      account.lastErrorAt = new Date();
      await account.save();
      return { connected: false, message: error.message };
    }
  }
}

module.exports = MetaInstagramProvider;
