// Instagram/Facebook account connection (used by Leads for Instagram DMs).
// Post, approval and publishing enums went with social publishing (Dec 2026).
// SOCIAL_PLATFORMS keeps every platform so historical account rows still validate.
// Follows the plain-array/helper-function convention used by orderStages.js
// rather than a JS enum-like object.

const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'youtube', 'linkedin', 'tiktok'];

const SOCIAL_ACCOUNT_STATUSES = [
  'NOT_CONFIGURED', // developer credentials missing
  'CONNECTED',
  'PERMISSION_REQUIRED',
  'RECONNECT_REQUIRED',
  'DISCONNECTED',
  'ERROR',
];

const SOCIAL_ACCOUNT_TYPES = ['page', 'business', 'creator', 'channel', 'organization', 'profile'];

const isValidPlatform = (platform) => SOCIAL_PLATFORMS.includes(platform);

// Error classification for Meta Graph calls — decides retry vs.
// permanent failure vs. "needs reconnect" vs. "needs permission".
const SOCIAL_ERROR_CLASSES = {
  RECONNECT_REQUIRED: 'RECONNECT_REQUIRED', // 401 / invalid token
  PERMISSION_ERROR: 'PERMISSION_ERROR', // 403 / missing scope
  RATE_LIMITED: 'RATE_LIMITED', // 429
  TRANSIENT: 'TRANSIENT', // 5xx / network
  PERMANENT: 'PERMANENT', // 4xx validation, bad content, etc.
};

function classifyHttpError(status) {
  if (status === 401) return SOCIAL_ERROR_CLASSES.RECONNECT_REQUIRED;
  if (status === 403) return SOCIAL_ERROR_CLASSES.PERMISSION_ERROR;
  if (status === 429) return SOCIAL_ERROR_CLASSES.RATE_LIMITED;
  if (status >= 500) return SOCIAL_ERROR_CLASSES.TRANSIENT;
  if (!status) return SOCIAL_ERROR_CLASSES.TRANSIENT; // network error, no response
  return SOCIAL_ERROR_CLASSES.PERMANENT;
}

module.exports = {
  SOCIAL_PLATFORMS,
  SOCIAL_ACCOUNT_STATUSES,
  SOCIAL_ACCOUNT_TYPES,
  SOCIAL_ERROR_CLASSES,
  isValidPlatform,
  classifyHttpError,
};
