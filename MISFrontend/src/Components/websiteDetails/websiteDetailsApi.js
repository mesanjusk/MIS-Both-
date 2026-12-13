import api from '../../apiClient.js';
import { buildPayload, detailsFromView } from './websiteDetailsModel';

// Website details are read and saved through the Website Items API, so they
// land in the same item_web_profiles record (keyed by Item_uuid) that
// sanjusk.in already reads. No second item is ever created.

export const errorText = (e, fallback) => e?.response?.data?.message || e?.response?.data?.error || fallback;

export async function loadWebsiteView(itemUuid) {
  const { data } = await api.get('/api/website-items/' + encodeURIComponent(itemUuid), { cache: false });
  return data.result;
}

export async function loadWebsiteDetails(itemUuid) {
  return detailsFromView(await loadWebsiteView(itemUuid));
}

/** Save simple details on an existing MIS item. Returns the saved details. */
export async function saveWebsiteDetails(itemUuid, details) {
  const view = await loadWebsiteView(itemUuid);
  const { data } = await api.put('/api/website-items/' + encodeURIComponent(itemUuid), buildPayload(view, details));
  return detailsFromView(data.result);
}

/** Upload one image to Cloudinary through MIS. purpose: 'display' (photo) or 'template'. */
export async function uploadWebsiteImage(file, purpose) {
  const body = new FormData();
  body.append('file', file);
  const { data } = await api.post('/api/website-items/uploads?purpose=' + purpose, body);
  return data.result;
}
