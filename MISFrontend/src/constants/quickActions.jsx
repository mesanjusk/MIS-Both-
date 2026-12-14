import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import EmailRoundedIcon from '@mui/icons-material/EmailRounded';
import PaymentsRoundedIcon from '@mui/icons-material/PaymentsRounded';
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded';
import PeopleRoundedIcon from '@mui/icons-material/PeopleRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import StoreRoundedIcon from '@mui/icons-material/StoreRounded';
import ChatRoundedIcon from '@mui/icons-material/ChatRounded';
import AssessmentRoundedIcon from '@mui/icons-material/AssessmentRounded';
import PrintRoundedIcon from '@mui/icons-material/PrintRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import EventAvailableRoundedIcon from '@mui/icons-material/EventAvailableRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded';
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import QrCodeScannerRoundedIcon from '@mui/icons-material/QrCodeScannerRounded';
import GroupRoundedIcon from '@mui/icons-material/GroupRounded';
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded';
import { ROUTES } from './routes';

/**
 * The navbar's Quick menu (formerly the right sidebar rail).
 *
 * Labels are the keys stored in `rightActionsHidden` / `rightLinksHidden`
 * (user prefs and admin permissions), so they must not be renamed.
 */
export const QUICK_ACTIONS = [
  { label: 'Day Book', path: ROUTES.DAY_BOOK, icon: <MenuBookRoundedIcon fontSize="small" />, color: 'primary' },
  { label: 'Send Email', path: ROUTES.EMAIL_COMPOSE, icon: <EmailRoundedIcon fontSize="small" />, color: 'success' },
  { label: 'UPI Payment', path: ROUTES.UPI_PAYMENT, icon: <PaymentsRoundedIcon fontSize="small" />, color: 'warning' },
  { label: 'Cash & Bank', path: ROUTES.REPORTS_TRANSACTION_4D, icon: <ReceiptLongRoundedIcon fontSize="small" />, color: 'error' },
  { label: 'Attendance', path: ROUTES.ATTENDANCE_REPORT, icon: <PeopleRoundedIcon fontSize="small" />, color: 'secondary' },
];

export const QUICK_LINKS = [
  { label: 'Orders', path: ROUTES.REPORTS_ORDERS, icon: <AssignmentRoundedIcon fontSize="small" /> },
  { label: 'Business', path: ROUTES.BUSINESS_CONTROL, icon: <StoreRoundedIcon fontSize="small" /> },
  { label: 'Post Print', path: ROUTES.POST_PRINTING_CONTROL, icon: <PrintRoundedIcon fontSize="small" /> },
  { label: 'Workflows', path: ROUTES.WORKFLOW_TEMPLATES, icon: <AccountTreeRoundedIcon fontSize="small" /> },
  { label: 'WhatsApp', path: ROUTES.WHATSAPP, icon: <ChatRoundedIcon fontSize="small" /> },
  { label: 'Reports', path: ROUTES.REPORTS_TRANSACTIONS, icon: <AssessmentRoundedIcon fontSize="small" /> },
  { label: 'Attendance', path: ROUTES.ATTENDANCE, icon: <PeopleRoundedIcon fontSize="small" /> },
  { label: 'Dispatch', path: ROUTES.REPORTS_DELIVERY, icon: <LocalShippingRoundedIcon fontSize="small" /> },
];

/**
 * "More pages" links (formerly the footer bar). Labels are the keys stored in
 * `footerHidden`, so they must not be renamed.
 */
export const QUICK_PAGES = [
  { label: 'Home', path: ROUTES.HOME, icon: <HomeRoundedIcon fontSize="small" /> },
  { label: 'Orders', path: ROUTES.REPORTS_ORDERS_LIST, icon: <AssignmentRoundedIcon fontSize="small" /> },
  { label: 'Attendance', path: ROUTES.ATTENDANCE, icon: <EventAvailableRoundedIcon fontSize="small" /> },
  { label: 'Tasks', path: ROUTES.PENDING_TASKS, icon: <TaskAltRoundedIcon fontSize="small" /> },
  { label: 'WhatsApp', path: ROUTES.WHATSAPP, icon: <ChatRoundedIcon fontSize="small" /> },
  { label: 'Day Book', path: ROUTES.DAY_BOOK, icon: <MenuBookRoundedIcon fontSize="small" /> },
  { label: 'Call Logs', path: ROUTES.CALL_LOGS, icon: <PhoneRoundedIcon fontSize="small" /> },
  { label: 'SOP Tasks', path: ROUTES.SOP, icon: <ChecklistRoundedIcon fontSize="small" /> },
  { label: 'Account Book', path: ROUTES.REPORTS_TRANSACTIONS, icon: <AccountBalanceWalletRoundedIcon fontSize="small" /> },
  { label: 'Business', path: ROUTES.BUSINESS_CONTROL, icon: <StoreRoundedIcon fontSize="small" /> },
  { label: 'Post Print', path: ROUTES.POST_PRINTING_CONTROL, icon: <PrintRoundedIcon fontSize="small" /> },
  { label: 'Invoices', path: ROUTES.INVOICES_LIST, icon: <DescriptionRoundedIcon fontSize="small" /> },
  { label: 'UPI Payment', path: ROUTES.UPI_PAYMENT, icon: <QrCodeScannerRoundedIcon fontSize="small" /> },
  { label: 'Reports', path: ROUTES.REPORTS_BILLS, icon: <AssessmentRoundedIcon fontSize="small" /> },
  { label: 'Customers', path: ROUTES.REPORTS_CUSTOMERS, icon: <GroupRoundedIcon fontSize="small" /> },
  { label: 'Items', path: ROUTES.REPORTS_ITEMS, icon: <Inventory2RoundedIcon fontSize="small" /> },
];

export const QUICK_PAGE_LABELS = QUICK_PAGES.map((p) => p.label);

export const QUICK_ACTION_LABELS = QUICK_ACTIONS.map((a) => a.label);
export const QUICK_LINK_LABELS = QUICK_LINKS.map((l) => l.label);

/**
 * Entries still shown after admin and user hiding and page toggles.
 *
 * `isPathBlocked` lets the caller drop pages the main menu hides from this user
 * (role or group restrictions), so the Quick menu never offers a link the
 * route guard would refuse. `excludePaths` removes duplicates of entries
 * already shown in an earlier section.
 */
export function visibleQuickEntries(entries, {
  adminHidden = [], userHidden = [], isPageDisabled, isPathBlocked, excludePaths,
}) {
  return entries.filter(
    (e) =>
      !adminHidden.includes(e.label) &&
      !userHidden.includes(e.label) &&
      (typeof isPageDisabled !== 'function' || !isPageDisabled(e.path)) &&
      (typeof isPathBlocked !== 'function' || !isPathBlocked(e.path)) &&
      !(excludePaths && excludePaths.has(e.path)),
  );
}
