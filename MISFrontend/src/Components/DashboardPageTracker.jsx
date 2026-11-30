import { useEffect, useRef } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import api from '../apiClient';
import { ROUTES } from '../constants/routes';
import { getStoredToken } from '../utils/authStorage';

const publicPages = new Set([ROUTES.ROOT, ROUTES.LOGIN, ROUTES.REGISTER, ROUTES.PUBLIC_INVOICE, ROUTES.UPI_COLLECT_PUBLIC]);
const patterns = [...new Set([...Object.values(ROUTES), ROUTES.OPERATIONS_USERS + '/:userUuid', ROUTES.SOCIAL_CREATE_POST + '/:id'])].sort((a,b) => b.length - a.length);
export default function DashboardPageTracker() {
  const { pathname, key } = useLocation();
  const previous = useRef(null);
  useEffect(() => {
    if (!getStoredToken() || previous.current === key) return;
    const page = patterns.find((pattern) => matchPath({ path: pattern, end: true }, pathname));
    if (!page || publicPages.has(page)) return;
    previous.current = key;
    api.post('/api/activity-log/page', { page }).catch(() => {});
  }, [pathname, key]);
  return null;
}
