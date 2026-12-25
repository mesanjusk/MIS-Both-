const mongoose = require('mongoose');

const PING_TIMEOUT_MS = 3000;

/**
 * Whether the service can answer real requests: connected to MongoDB, and
 * MongoDB replying. Returns only a boolean — the endpoint is public, so no
 * reason, host or error text is exposed.
 */
async function getReadiness(connection = mongoose.connection) {
  if (connection.readyState !== 1) return false;

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), PING_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      connection.db.admin().ping().then(() => true, () => false),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { getReadiness };
