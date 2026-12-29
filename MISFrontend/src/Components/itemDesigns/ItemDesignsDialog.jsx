import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Button, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Typography, useMediaQuery, useTheme } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CollectionsRoundedIcon from '@mui/icons-material/CollectionsRounded';
import api from '../../apiClient.js';
import { useAuth } from '../../context/AuthContext';
import ItemDesignsPanel from './ItemDesignsPanel';

// Photos, designs and add-ons of an item, in one window, from every place an item
// or a wedding card number is edited. sanjusk.in reads the same item.
export default function ItemDesignsDialog({ open, onClose, itemUuid = '', card = '', itemName }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const [id, setId] = useState(itemUuid);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const close = () => { if (!editing || window.confirm('Close this window? Changes you have not saved are lost.')) onClose(); };

  // A card number belongs to the one Wedding Card item.
  useEffect(() => {
    setId(itemUuid); setError('');
    if (!open || itemUuid || !card) return undefined;
    let live = true;
    api.get('/api/item-designs/products')
      .then(({ data }) => { if (live) setId((data.result || []).find((p) => p.wedding)?.itemUuid || ''); })
      .catch(() => { if (live) setError('The card could not be opened. Close this window and try again.'); });
    return () => { live = false; };
  }, [open, itemUuid, card]);

  return (
    <Dialog open={open} onClose={(_, reason) => reason === 'escapeKeyDown' && close()} fullScreen={phone} fullWidth maxWidth="lg" scroll="paper">
      <DialogTitle sx={{ pr: 6 }}>
        {itemName || 'Photos, designs and add-ons'}
        <Typography variant="body2" color="text.secondary">Photos, designs and add-ons, for billing and sanjusk.in together</Typography>
        <IconButton aria-label="Close" onClick={close} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ p: { xs: 0, md: 1 } }}>
        {error ? <Alert severity="error">{error}</Alert> : id ? <ItemDesignsPanel key={`${id} ${card}`} itemUuid={id} card={card} onEditing={setEditing} /> : <LinearProgress />}
      </DialogContent>
    </Dialog>
  );
}
ItemDesignsDialog.propTypes = { open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, itemUuid: PropTypes.string, card: PropTypes.string, itemName: PropTypes.string };

/** The button for the item screens. Admins only, like the rest of the item master. */
export function ItemDesignsButton({ itemUuid, card, itemName, size }) {
  const { isAdmin } = useAuth();
  const [open, setOpen] = useState(false);
  if (!isAdmin || !(itemUuid || card)) return null;
  return (
    <>
      <Button type="button" variant="outlined" size={size} startIcon={<CollectionsRoundedIcon />} onClick={() => setOpen(true)} sx={{ alignSelf: 'flex-start' }}>
        Photos, designs and add-ons
      </Button>
      {open && <ItemDesignsDialog open onClose={() => setOpen(false)} itemUuid={itemUuid} card={card} itemName={itemName} />}
    </>
  );
}
ItemDesignsButton.propTypes = { itemUuid: PropTypes.string, card: PropTypes.string, itemName: PropTypes.string, size: PropTypes.string };
