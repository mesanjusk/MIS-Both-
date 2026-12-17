import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import toast from 'react-hot-toast';
import { Button, Stack, Typography } from '@mui/material';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import api from '../../apiClient.js';
import ItemPricesDialog from './ItemPricesDialog';
import { errorText, loadItemPrices } from './itemPricesApi';
import { summary } from './itemPricesModel';

/**
 * "Options & prices" on the Edit Item screen: sizes, GSM, paper, print side,
 * lamination… and their rates, kept inside this one item. Shown for finished
 * items and services once the item is saved (it needs the item's Item_uuid).
 * Wedding Cards keep their own prices in Rate Card Master.
 */
export default function ItemPricesButton({ itemId }) {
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

ItemPricesButton.propTypes = { itemId: PropTypes.string };
