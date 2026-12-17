import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import { Button, Stack, Typography } from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import api from '../../apiClient.js';
import ItemPricesDialog from './ItemPricesDialog';
import { errorText, loadItemPrices, saveItemPrices } from './itemPricesApi';
import { summary } from './itemPricesModel';

const ADD_ITEM_URL = '/api/items/addItem';
const WEDDING_CARD_NAME = /wedding\s*cards?/i;
const SELLABLE_TYPES = new Set(['finished_item', 'service']);

/**
 * "Options & prices": sizes, GSM, paper, print side, lamination… and their
 * rates, kept inside this one item. Shown for finished items and services.
 * Wedding Cards keep their own prices in Rate Card Master.
 *
 *   <ItemPricesButton itemId={itemId} />   Edit Item (saved straight away)
 *   <ItemPricesButton newItem={form} />    Add Item: kept on screen and saved
 *     right after the screen's own "Save Item" creates the item (we watch for
 *     that one successful POST /api/items/addItem, as Website details does).
 */
export default function ItemPricesButton({ itemId, newItem }) {
  if (newItem) return <NewItemPrices newItem={newItem} />;
  return <SavedItemPrices itemId={itemId} />;
}

function NewItemPrices({ newItem }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const pendingRef = useRef(null);
  pendingRef.current = pending;

  useEffect(() => {
    if (!pending) return undefined;
    const id = api.interceptors.response.use(async (response) => {
      const cfg = response?.config || {};
      const created = response?.data?.result;
      if (String(cfg.method).toLowerCase() === 'post' && cfg.url === ADD_ITEM_URL && response.status === 201 && created?.Item_uuid && pendingRef.current) {
        const table = pendingRef.current;
        pendingRef.current = null;
        try {
          await saveItemPrices(created.Item_uuid, { ...table, revision: 0 });
          toast.success('Options and prices saved with the item');
        } catch (e) {
          toast.error(`Item saved, but options and prices were not: ${errorText(e, 'open the item and add them again.')}`);
        }
      }
      return response;
    });
    return () => api.interceptors.response.eject(id);
  }, [pending]);

  const name = String(newItem.Item_name || '');
  if (WEDDING_CARD_NAME.test(name) || !SELLABLE_TYPES.has(newItem.itemType || 'finished_item')) return null;

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
      <Button type="button" variant="outlined" startIcon={<TuneRoundedIcon />} onClick={() => setOpen(true)} sx={{ alignSelf: 'flex-start' }}>
        Options &amp; prices (size, GSM, paper…)
      </Button>
      <Typography variant="caption" color="text.secondary">
        {pending ? `${summary(pending)} · saved with the item` : 'Optional. Sizes, GSM, paper… and their rates, inside this one item.'}
      </Typography>
      {open && (
        <ItemPricesDialog
          open={open}
          onClose={() => setOpen(false)}
          itemName={name || 'New item'}
          initial={pending}
          onSaved={(table) => {
            setPending(table);
            setOpen(false);
            toast.success('Options and prices will be saved with the item');
          }}
        />
      )}
    </Stack>
  );
}

NewItemPrices.propTypes = {
  newItem: PropTypes.shape({ Item_name: PropTypes.string, itemType: PropTypes.string }).isRequired,
};

function SavedItemPrices({ itemId }) {
  const [state, setState] = useState({ item: null, table: null, allowed: false, loading: true, error: '' });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!itemId) return undefined;
    let live = true;
    (async () => {
      try {
        const { data } = await api.get(`/api/items/${itemId}`, { cache: false });
        const itemUuid = data?.result?.Item_uuid;
        if (!itemUuid) { if (live) setState((s) => ({ ...s, loading: false })); return; }
        const result = await loadItemPrices(itemUuid);
        if (live) setState({ item: result.item, table: result.table, allowed: result.allowed, loading: false, error: '' });
      } catch (e) {
        if (live) setState((s) => ({ ...s, loading: false, error: errorText(e, 'Options and prices could not be loaded.') }));
      }
    })();
    return () => { live = false; };
  }, [itemId]);

  if (state.loading || !state.item || !state.allowed) return null;

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ my: 1 }}>
      <Button type="button" variant="outlined" startIcon={<TuneRoundedIcon />} onClick={() => setOpen(true)} sx={{ alignSelf: 'flex-start' }}>
        Options &amp; prices (size, GSM, paper…)
      </Button>
      <Typography variant="caption" color={state.error ? 'error' : 'text.secondary'}>{state.error || summary(state.table)}</Typography>
      {open && (
        <ItemPricesDialog
          open={open}
          onClose={() => setOpen(false)}
          itemUuid={state.item.itemUuid}
          itemName={state.item.name}
          initial={state.table}
          onSaved={(table) => {
            setState((s) => ({ ...s, table }));
            setOpen(false);
            toast.success('Options and prices saved');
          }}
        />
      )}
    </Stack>
  );
}

SavedItemPrices.propTypes = { itemId: PropTypes.string };

ItemPricesButton.propTypes = {
  itemId: PropTypes.string,
  newItem: PropTypes.shape({ Item_name: PropTypes.string, itemType: PropTypes.string }),
};
