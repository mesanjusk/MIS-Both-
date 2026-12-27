import { useEffect, useState } from 'react';
import api from '../../apiClient.js';

/**
 * What a bill or order line can choose: { items: Map(Item_uuid -> info), cards: [info] }.
 * items have a price list, designs or add-ons; cards are the wedding card numbers.
 * Loaded once per screen.
 */
export default function useBillingItems() {
  const [info, setInfo] = useState(() => ({ items: new Map(), cards: [] }));
  useEffect(() => {
    let alive = true;
    api.get('/api/item-prices/billing', { cache: false })
      .then(({ data }) => {
        if (!alive) return;
        setInfo({ items: new Map((data?.result?.items || []).map((t) => [t.itemUuid, t])), cards: data?.result?.cards || [] });
      })
      .catch(() => { /* billing still works with typed rates */ });
    return () => { alive = false; };
  }, []);
  return info;
}
