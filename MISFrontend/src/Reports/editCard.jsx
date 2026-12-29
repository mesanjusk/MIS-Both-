import { useState } from 'react';
import PropTypes from 'prop-types';
import { Button, Dialog, DialogContent, DialogTitle, IconButton, Stack, Typography } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SellRoundedIcon from '@mui/icons-material/SellRounded';
import { useAuth } from '../context/AuthContext';
import WeddingCardCatalog from '../Components/rates/WeddingCardCatalog';
import { ItemDesignsButton } from '../Components/itemDesigns/ItemDesignsDialog';

/** Edit Item for a wedding card number. card: a row of useBillingItems().cards. */
export default function EditCard({ card, closeModal }) {
  const { isSuperAdmin } = useAuth();
  const [prices, setPrices] = useState(false);
  return (
    <Stack spacing={1.5} sx={{ p: 1.5 }}>
      <Typography variant="h6" fontWeight={800}>{card.name}</Typography>
      <Typography variant="body2" color="text.secondary">{card.designs ? `${card.designs} design${card.designs === 1 ? '' : 's'}` : 'No designs yet'}, {card.addons ? `${card.addons} add-on${card.addons === 1 ? '' : 's'}` : 'no add-ons yet'}</Typography>
      <ItemDesignsButton itemUuid={card.itemUuid} card={card.card} itemName={card.name} />
      {isSuperAdmin && <Button variant="outlined" startIcon={<SellRoundedIcon />} onClick={() => setPrices(true)} sx={{ alignSelf: 'flex-start' }}>Price and charges</Button>}
      <Button onClick={closeModal} sx={{ alignSelf: 'flex-start' }}>Close</Button>
      <Dialog open={prices} onClose={() => setPrices(false)} fullWidth maxWidth="md">
        <DialogTitle sx={{ pr: 6 }}>{card.name}<IconButton aria-label="Close" onClick={() => setPrices(false)} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></DialogTitle>
        <DialogContent sx={{ p: 1 }}>{prices && <WeddingCardCatalog startCard={card.card} />}</DialogContent>
      </Dialog>
    </Stack>
  );
}
EditCard.propTypes = {
  card: PropTypes.shape({ name: PropTypes.string, card: PropTypes.string, itemUuid: PropTypes.string, designs: PropTypes.number, addons: PropTypes.number }).isRequired,
  closeModal: PropTypes.func.isRequired,
};
