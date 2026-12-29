import { useCallback, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Alert, Button, CircularProgress, Stack } from '@mui/material';
import axios from '../apiClient';
import OrderUpdate from './OrderUpdate';
import UpdateDelivery from './updateDelivery';

/**
 * One order opened from its own address: /orderUpdate/:id, and
 * /updateDelivery/:id with `billing`. Loads the order first; both editors need it.
 */
export default function OrderPage({ billing = false }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await axios.get(`/api/orders/${encodeURIComponent(id)}`, { cache: false });
      const found = data?.result || data;
      const latest = (found.Status || []).at(-1);
      setOrder({ ...found, highestStatusTask: latest });
    } catch (e) {
      setError(e?.response?.status === 404 ? 'This order was not found.' : 'The order could not be opened.');
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const close = () => (window.history.length > 1 ? navigate(-1) : navigate('/home'));
  if (error) return <Alert severity="error" sx={{ m: 2 }} action={<><Button size="small" onClick={load}>Try again</Button><Button size="small" onClick={close}>Back</Button></>}>{error}</Alert>;
  if (!order) return <Stack alignItems="center" sx={{ py: 8 }}><CircularProgress size={28} aria-label="Opening the order" /></Stack>;
  return billing ? <UpdateDelivery order={order} onClose={close} />
    : <OrderUpdate order={order} onClose={close} onOrderPatched={(_, patch) => patch && setOrder((o) => ({ ...o, ...patch }))} startWithInvoice={params.get('createInvoice') === '1'} />;
}
OrderPage.propTypes = { billing: PropTypes.bool };
