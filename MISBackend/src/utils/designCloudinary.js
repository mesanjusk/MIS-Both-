// Cloudinary account for design photos, templates and print files.
//
// Designs are stored in the sanjusk.in Cloudinary account (the website's own
// media account), not necessarily the one MIS uses for its other uploads. Its
// keys are set on the MIS server as three separate env vars, so MIS's own
// CLOUDINARY_* settings are left exactly as they are:
//
//   DESIGN_CLOUDINARY_CLOUD_NAME, DESIGN_CLOUDINARY_API_KEY, DESIGN_CLOUDINARY_API_SECRET
//
// When they are not set, photos and template pictures go to MIS's own account:
// they are public pictures and the website shows them by address, from either
// account. Private print files still need the sanjusk.in keys, because their
// links are signed for one account.

const { v2: cloudinary } = require("cloudinary");

function designAccount() {
  const cloud_name = String(process.env.DESIGN_CLOUDINARY_CLOUD_NAME || "").trim();
  const api_key = String(process.env.DESIGN_CLOUDINARY_API_KEY || "").trim();
  const api_secret = String(process.env.DESIGN_CLOUDINARY_API_SECRET || "").trim();
  return cloud_name && api_key && api_secret ? { cloud_name, api_key, api_secret } : null;
}

const misAccount = () => {
  const cloud_name = String(process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const api_key = String(process.env.CLOUDINARY_API_KEY || "").trim();
  const api_secret = String(process.env.CLOUDINARY_API_SECRET || "").trim();
  return cloud_name && api_key && api_secret ? { cloud_name, api_key, api_secret } : null;
};
const accountFor = (options = {}) => designAccount() || (options.type === "authenticated" ? null : misAccount());

/** Whether each account answers. Reads nothing from it. */
async function checkAccounts() {
  const check = async (account) => {
    if (!account) return "keys missing";
    try { return (await cloudinary.api.ping(account)).status === "ok" ? "ready" : "not answering"; }
    catch (err) { return String(err?.error?.message || err?.message || "failed").slice(0, 120); }
  };
  const [design, mis] = await Promise.all([check(designAccount()), check(misAccount())]);
  return { design, mis };
}

// Upload a buffer. Account keys are passed per call, so the global MIS
// Cloudinary configuration is never changed.
function uploadBuffer(buffer, options) {
  const account = accountFor(options);
  if (!account) return Promise.reject(Object.assign(new Error("Design Cloudinary account not configured"), { notConfigured: true }));
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream({ ...options, ...account }, (err, out) => (err ? reject(err) : resolve(out))).end(buffer);
  });
}

// Download link to a private ("authenticated") print file that stops
// working after ten minutes.
function signedUrl(publicId, format, { minutes = 10 } = {}) {
  const account = designAccount();
  if (!account) throw Object.assign(new Error("Design Cloudinary account not configured"), { notConfigured: true });
  return cloudinary.utils.private_download_url(publicId, format || "", {
    ...account, type: "authenticated", resource_type: "image",
    expires_at: Math.floor(Date.now() / 1000) + minutes * 60,
  });
}

module.exports = { checkAccounts, designAccount, uploadBuffer, signedUrl };
