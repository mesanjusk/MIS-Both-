const AppError = require('../../../utils/AppError');
const MetaFacebookProvider = require('./MetaFacebookProvider');
const MetaInstagramProvider = require('./MetaInstagramProvider');

// Only the Meta accounts remain: Leads reads Instagram DMs through the
// Instagram professional account, which Meta connects together with its
// Facebook page. Publishing providers (YouTube, LinkedIn, TikTok) and all
// publishing methods were removed in the Dec 2026 core cleanup.
const providers = {
  facebook: new MetaFacebookProvider(),
  instagram: new MetaInstagramProvider(),
};

function getProvider(platform) {
  const provider = providers[platform];
  if (!provider) throw new AppError(`Unsupported platform "${platform}"`, 400);
  return provider;
}

module.exports = { providers, getProvider };
