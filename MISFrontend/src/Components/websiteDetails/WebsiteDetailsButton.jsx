import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import { Button, Stack, Typography } from '@mui/material';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import api from '../../apiClient.js';
import WebsiteDetailsPanel from './WebsiteDetailsPanel';
import { errorText, loadWebsiteDetails, saveWebsiteDetails } from './websiteDetailsApi';
import { emptyDetails, summary } from './websiteDetailsModel';

const ADD_ITEM_URL = '/api/items/addItem';

/**
 * "Website details" button for the normal MIS item screens.
 *
 *   <WebsiteDetailsButton newItem={form} />   on Add Item (item not saved yet)
 *   <WebsiteDetailsButton itemId={itemId} />  on Edit Item (Mongo _id)
 *
 * On Add Item the details are kept on screen and saved right after the item
 * itself is saved by the screen's own "Save Item" (we watch for that one
 * successful POST /api/items/addItem while this button is on screen, then save
 * the details for the new Item_uuid). The Add Item screen's code is unchanged.
 * On Edit Item the details are saved straight away.
 *
 * Only finished items are sold on sanjusk.in, so the button is hidden for raw
 * materials, services and consumables.
 */
export default function WebsiteDetailsButton({ newItem, itemId }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null); // Add Item: details waiting for the item save
  const [existing, setExisting] = useState({ item: null, details: null, loading: false, error: '' });
  const pendingRef = useRef(null);
  pendingRef.current = pending;
  const isNew = Boolean(newItem);

  // ---- Edit Item: find the item's Item_uuid ----------------------------------------------
  useEffect(() => {
    if (!itemId) return undefined;
    let live = true;
    api.get(`/api/items/${itemId}`, { cache: false })
      .then(({ data }) => { if (live) setExisting((s) => ({ ...s, item: data?.result || null })); })
      .catch(() => {});
    return () => { live = false; };
  }, [itemId]);

  // ---- Add Item: save waiting details once the item exists --------------------------------
  useEffect(() => {
    if (!isNew || !pending) return undefined;
    const id = api.interceptors.response.use(async (response) => {
      const cfg = response?.config || {};
      const created = response?.data?.result;
      if (String(cfg.method).toLowerCase() === 'post' && cfg.url === ADD_ITEM_URL && response.status === 201 && created?.Item_uuid && pendingRef.current) {
        const details = pendingRef.current;
        pendingRef.current = null;
        try {
          await saveWebsiteDetails(created.Item_uuid, details);
          toast.success('Website details saved for sanjusk.in');
        } catch (e) {
          toast.error(`Item saved, but website details were not: ${errorText(e, 'please open the item and add them again.')}`);
        }
      }
      return response;
    });
    return () => api.interceptors.response.eject(id);
  }, [isNew, pending]);

  const itemType = newItem ? newItem.itemType : existing.item?.itemType;
  if ((itemType || 'finished_item') !== 'finished_item') return null;
  if (itemId && !existing.item?.Item_uuid) return null;

  const itemName = newItem ? newItem.Item_name : existing.item?.Item_name;
  const itemUuid = existing.item?.Item_uuid || null;

  const openPanel = async () => {
    setOpen(true);
    if (!itemUuid) return;
    setExisting((s) => ({ ...s, loading: true, error: '' }));
    try {
      const details = await loadWebsiteDetails(itemUuid);
      setExisting((s) => ({ ...s, details, loading: false }));
    } catch (e) {
      setExisting((s) => ({ ...s, loading: false, error: errorText(e, 'Website details could not be loaded.') }));
    }
  };

  const onSave = async (details) => {
    if (itemUuid) {
      const saved = await saveWebsiteDetails(itemUuid, details);
      setExisting((s) => ({ ...s, details: saved }));
      toast.success('Website details saved for sanjusk.in');
    } else {
      setPending(details);
      toast.success('Website details will be saved with the item');
    }
    setOpen(false);
  };

  const shown = itemUuid ? existing.details : pending;
  const initial = itemUuid ? existing.details : (pending || emptyDetails(newItem?.description || ''));

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
      <Button type="button" variant="outlined" startIcon={<LanguageRoundedIcon />} onClick={openPanel} sx={{ alignSelf: 'flex-start' }}>
        Website details (photos, templates)
      </Button>
      <Typography variant="caption" color="text.secondary">
        {shown ? summary(shown) + (itemUuid ? '' : ' · saved with the item') : 'Optional. Add photos and templates for sanjusk.in.'}
      </Typography>
      <WebsiteDetailsPanel
        open={open}
        onClose={() => setOpen(false)}
        itemName={itemName}
        itemUuid={itemUuid}
        initial={initial}
        loading={Boolean(itemUuid) && existing.loading}
        loadError={itemUuid ? existing.error : ''}
        onSave={onSave}
        saveLabel={itemUuid ? 'Save website details' : 'Done'}
        note={itemUuid ? '' : 'These details are saved together with the item when you press Save Item.'}
      />
    </Stack>
  );
}

WebsiteDetailsButton.propTypes = {
  newItem: PropTypes.shape({ Item_name: PropTypes.string, itemType: PropTypes.string, description: PropTypes.string }),
  itemId: PropTypes.string,
};
