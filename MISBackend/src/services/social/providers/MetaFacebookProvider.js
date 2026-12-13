const SocialProvider = require('./SocialProvider');
const { graphGet } = require('./metaGraphClient');
const { decryptToken } = require('../socialTokenCrypto');
const AppError = require('../../../utils/AppError');

// Facebook Pages only — CLAUDE.md: "Facebook must support Pages, not
// arbitrary personal-profile posting." OAuth is handled once for both
// Facebook + Instagram by metaOAuthService.js.
class MetaFacebookProvider extends SocialProvider {
  constructor() {
    super('facebook');
  }

  isConfigured() {
    return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
  }

  _token(account) {
    const token = decryptToken(account.accessTokenEncrypted);
    if (!token) throw new AppError('Facebook Page is not connected (no access token on file)', 400);
    return token;
  }

  async validateConnection(account) {
    try {
      const data = await graphGet(account.platformAccountId, { fields: 'id,name' }, this._token(account));
      account.status = 'CONNECTED';
      account.lastValidatedAt = new Date();
      account.lastError = null;
      account.name = data.name || account.name;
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

module.exports = MetaFacebookProvider;
