// Authorization for the Instagram connection (used by Leads). Post, approval,
// publishing and analytics permissions went with social publishing (Dec 2026).
//
// This codebase has no generic "permission string" ACL system (see
// services/permissionService.js) — authorization is role-tier based
// (utils/roleHierarchy.js) with an optional per-Usergroup override map
// (repositories/usergroup.js `modulePermissions`). This service follows that
// exact same convention (mirrors getWhatsAppPermissionsForGroup) instead of
// bolting on a parallel permission-string engine, extended with the
// social.* keys added to Usergroup.modulePermissions.
const Usergroup = require('../../repositories/usergroup');
const { tierFor } = require('../../utils/roleHierarchy');

// Role-tier defaults, used whenever a Usergroup has no modulePermissions
// configured yet. Unchanged for the two keys that remain: anyone may see the
// connection status; connecting/disconnecting needs tier 4 (admin/owner).
function defaultSocialPermissions(userGroup) {
  const tier = tierFor(userGroup);
  return {
    socialView: true,
    socialAccountsManage: tier >= 4,
  };
}

const PERMISSION_KEYS = ['socialView', 'socialAccountsManage'];

async function getSocialPermissionsForGroup(userGroup) {
  const fallback = defaultSocialPermissions(userGroup);
  if (!userGroup) return fallback;

  const group = await Usergroup.findOne({ User_group: userGroup }).lean();
  const configured = PERMISSION_KEYS.filter((key) => group?.modulePermissions?.[key] !== undefined);
  if (!configured.length) return fallback;

  const overrides = {};
  for (const key of configured) overrides[key] = group.modulePermissions[key];
  return { ...fallback, ...overrides };
}

async function hasSocialPermission(userGroup, key) {
  const perms = await getSocialPermissionsForGroup(userGroup);
  return Boolean(perms[key]);
}

module.exports = {
  defaultSocialPermissions,
  getSocialPermissionsForGroup,
  hasSocialPermission,
  PERMISSION_KEYS,
};
