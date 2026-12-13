import axios from '../apiClient';

// Instagram connection used by Leads (Instagram DMs). The rest of the social
// media module (posts, calendar, library, approvals, publishing, analytics,
// campaigns) was removed in the December 2026 core cleanup.

export const listAccounts = (params = {}) => axios.get('/api/social/accounts', { params }).then((r) => r.data.data);
export const validateAccount = (id) => axios.post(`/api/social/accounts/${id}/validate`).then((r) => r.data.data);
export const disconnectAccount = (id) => axios.post(`/api/social/accounts/${id}/disconnect`).then((r) => r.data.data);
export const getConnectUrl = (provider) => axios.get(`/api/social/providers/${provider}/connect`).then((r) => r.data.authUrl);
