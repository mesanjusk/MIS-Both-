import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import axios from '../apiClient.js';
import toast, { Toaster } from 'react-hot-toast';
import { extractPhoneNumber, normalizeWhatsAppPhone } from '../utils/whatsapp.js';
import { FullscreenAddFormLayout } from '../Components/ui';
import { compactCardSx, compactFieldSx } from '../Components/ui/addFormStyles';
import {
  DEFAULT_TEMPLATE_LANGUAGE,
  WHATSAPP_TEMPLATES,
  buildOpeningBalancePayableParameters,
  buildOpeningBalanceReceivableParameters,
} from '../constants/whatsappTemplates';
import { ROUTES } from '../constants/routes';

// One screen for the two opening-balance entries that used to be separate,
// 70%-identical files (addRecievable.jsx / addPayable.jsx). Behaviour per mode
// is unchanged:
//   receivable — DR the customer, CR Opening Balance Equity (they owe us)
//   payable    — DR Opening Balance Equity, CR the account (we owe them)
const AS_ON_DATE = '01-04-2025';

const MODES = {
  receivable: {
    title: 'Add Receivable',
    partyWord: 'Customer',
    // Every party is selectable; no account filter.
    accountGroup: null,
    template: WHATSAPP_TEMPLATES.OPENING_BALANCE_RECEIVABLE,
    buildParameters: buildOpeningBalanceReceivableParameters,
    defaultDescription: 'Opening balance receivable',
    successMessage: 'Opening receivable added',
    journal: (partyUuid, amount) => [
      { Account_id: partyUuid, Type: 'Debit', Amount: amount },
      { Account_id: 'Opening Balance Equity', Type: 'Credit', Amount: amount },
    ],
  },
  payable: {
    title: 'Add Payable',
    partyWord: 'Account',
    accountGroup: 'Office & Vendor',
    template: WHATSAPP_TEMPLATES.OPENING_BALANCE_PAYABLE,
    buildParameters: buildOpeningBalancePayableParameters,
    defaultDescription: 'Opening balance payable',
    successMessage: 'Opening payable added',
    journal: (partyUuid, amount) => [
      { Account_id: 'Opening Balance Equity', Type: 'Debit', Amount: amount },
      { Account_id: partyUuid, Type: 'Credit', Amount: amount },
    ],
  },
};

export default function OpeningPartyBalanceEntry({ mode = 'receivable' }) {
  const config = MODES[mode] || MODES.receivable;
  const navigate = useNavigate();
  const location = useLocation();

  const [Description, setDescription] = useState('');
  const [Amount, setAmount] = useState('');
  const [userGroup, setUserGroup] = useState('');
  const [partyUuid, setPartyUuid] = useState('');
  const [allCustomerOptions, setAllCustomerOptions] = useState([]);
  const [loggedInUser, setLoggedInUser] = useState('');
  const [filteredOptions, setFilteredOptions] = useState([]);
  const [accountFilter, setAccountFilter] = useState('all');
  const [Customer_name, setCustomer_Name] = useState('');
  const [selectedImage, setSelectedImage] = useState(null);
  const [mobileToSend, setMobileToSend] = useState('');
  const [sendWhatsAppAfterSave, setSendWhatsAppAfterSave] = useState(false);
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const [isTransactionSaved, setIsTransactionSaved] = useState(false);

  useEffect(() => {
    const logInUser = location.state?.id || localStorage.getItem('User_name');
    if (logInUser) setLoggedInUser(logInUser);
    else navigate('/login');
  }, [location.state, navigate]);

  useEffect(() => {
    setUserGroup(localStorage.getItem('User_group'));
  }, []);

  useEffect(() => {
    axios.get('/api/customers/GetCustomersList')
      .then((res) => {
        if (res.data.success) setAllCustomerOptions(res.data.result);
      })
      .catch((err) => {
        console.error('Error fetching customer options:', err);
      });
  }, []);

  // The parties this mode chooses from.
  const partyOptions = useMemo(
    () => (config.accountGroup
      ? allCustomerOptions.filter((item) => item.Customer_group === config.accountGroup)
      : allCustomerOptions),
    [allCustomerOptions, config.accountGroup]
  );

  const filteredPartyOptions = useMemo(() => {
    if (!config.accountGroup) return partyOptions;
    const query = Customer_name.trim().toLowerCase();
    return partyOptions.filter((option) => {
      const matchesSearch = !query || option.Customer_name?.toLowerCase().includes(query);
      const matchesAccount = accountFilter === 'all' || option.Customer_uuid === accountFilter;
      return matchesSearch && matchesAccount;
    });
  }, [partyOptions, Customer_name, accountFilter, config.accountGroup]);

  const selectedCustomer = useMemo(
    () => allCustomerOptions.find((option) => option.Customer_uuid === partyUuid) || null,
    [allCustomerOptions, partyUuid]
  );

  const sendWhatsApp = async (phone = mobileToSend, customerData = null) => {
    if (!phone) return toast.error('Customer phone number is required');
    setIsSendingWhatsApp(true);

    try {
      const customer = customerData || selectedCustomer;
      const customerLabel = customer?.Customer_name || Customer_name || 'Customer';
      const payload = {
        to: normalizeWhatsAppPhone(phone),
        template_name: config.template,
        language: DEFAULT_TEMPLATE_LANGUAGE,
        Components: [{
          type: 'body',
          parameters: config.buildParameters({
            customerName: customerLabel,
            asOnDate: AS_ON_DATE,
            amount: String(Amount || '0'),
            description: Description || config.defaultDescription,
          }).map((text) => ({ type: 'text', text })),
        }],
      };

      const { data } = await axios.post('/api/whatsapp/send-template', payload);
      if (!data?.success) return toast.error(data?.error || 'Failed to send WhatsApp');
      toast.success('WhatsApp message sent');
    } catch (error) {
      toast.error(error?.response?.data?.error || 'Failed to send WhatsApp');
    } finally {
      setIsSendingWhatsApp(false);
    }
  };

  async function submit(e) {
    e.preventDefault();

    if (!Amount || Number.isNaN(Number(Amount)) || Number(Amount) <= 0) {
      toast.error('Please enter a valid amount.');
      return;
    }
    if (!partyUuid) {
      toast.error(`Please select ${config.partyWord === 'Account' ? 'an account' : 'a customer'}.`);
      return;
    }

    try {
      const amount = Number(Amount);
      const formData = new FormData();
      formData.append('Description', Description);
      formData.append('Total_Credit', amount);
      formData.append('Total_Debit', amount);
      formData.append('Payment_mode', 'Opening Balance');
      formData.append('Transaction_date', AS_ON_DATE);
      formData.append('Created_by', loggedInUser);
      formData.append('Journal_entry', JSON.stringify(config.journal(partyUuid, amount)));
      if (selectedImage) formData.append('image', selectedImage);

      const response = await axios.post('/api/transaction/addTransaction', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (response.data.success) {
        const customer = allCustomerOptions.find((option) => option.Customer_uuid === partyUuid);
        const phoneNumber = extractPhoneNumber(customer);
        setMobileToSend(phoneNumber);
        setIsTransactionSaved(true);
        toast.success(response.data.message || config.successMessage);

        if (sendWhatsAppAfterSave) await sendWhatsApp(phoneNumber, customer);

        navigate(ROUTES.REPORTS_ORDERS);
      } else {
        toast.error('Failed to add Transaction');
      }
    } catch (err) {
      console.error('Error adding Transaction:', err);
      toast.error('Error occurred while submitting the form.');
    }
  }

  const handleInputChange = (e) => {
    const value = e.target.value;
    setCustomer_Name(value);
    setFilteredOptions(value
      ? partyOptions.filter((option) => option.Customer_name.toLowerCase().includes(value.toLowerCase()))
      : []);
  };

  const closeModal = () => {
    if (userGroup === 'Office User' || userGroup === 'Admin User') navigate('/home');
  };

  return (
    <>
      <Toaster position="top-center" reverseOrder={false} />
      <FullscreenAddFormLayout onSubmit={submit} onClose={closeModal} submitLabel="Submit" cancelLabel="Close">
        <Paper sx={compactCardSx}>
          <Stack spacing={1.2}>
            <Typography variant="h6" fontWeight={700}>{config.title}</Typography>
            <TextField
              label="Search by Customer Name"
              value={Customer_name}
              onChange={handleInputChange}
              size="small"
              sx={compactFieldSx}
            />
            {config.accountGroup ? (
              <TextField
                label="Filter by Account"
                select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                size="small"
                sx={compactFieldSx}
              >
                <MenuItem value="all">All Accounts</MenuItem>
                {partyOptions.map((option) => (
                  <MenuItem key={option.Customer_uuid} value={option.Customer_uuid}>{option.Customer_name}</MenuItem>
                ))}
              </TextField>
            ) : null}
            <TextField
              label={`Matched ${config.partyWord === 'Account' ? 'Accounts' : 'Customers'}`}
              select
              value={partyUuid}
              onChange={(e) => setPartyUuid(e.target.value)}
              size="small"
              sx={compactFieldSx}
            >
              <MenuItem value="">Select {config.partyWord}</MenuItem>
              {(filteredOptions.length ? filteredOptions : filteredPartyOptions).map((option) => (
                <MenuItem key={option.Customer_uuid} value={option.Customer_uuid}>{option.Customer_name}</MenuItem>
              ))}
            </TextField>
            <Button variant="outlined" onClick={() => navigate('/addCustomer')}>Add Customer</Button>

            <TextField
              label="Description"
              autoComplete="off"
              onChange={(e) => setDescription(e.target.value)}
              value={Description}
              size="small"
              sx={compactFieldSx}
            />
            <TextField
              label="Amount"
              autoComplete="off"
              onChange={(e) => setAmount(e.target.value)}
              value={Amount}
              size="small"
              sx={compactFieldSx}
            />
            <TextField
              type="file"
              size="small"
              sx={compactFieldSx}
              inputProps={{ accept: 'image/*' }}
              onChange={(e) => setSelectedImage(e.target.files[0])}
              helperText="Upload supporting image (optional)"
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField label="Total Debit" value={Amount} InputProps={{ readOnly: true }} size="small" sx={compactFieldSx} />
              <TextField label="Total Credit" value={Amount} InputProps={{ readOnly: true }} size="small" sx={compactFieldSx} />
            </Stack>

            <Typography variant="caption" color="text.secondary">
              {config.partyWord}: {selectedCustomer?.Customer_name || 'Not selected'} · As on {AS_ON_DATE}
            </Typography>

            <FormControlLabel
              control={<Checkbox checked={sendWhatsAppAfterSave} onChange={(e) => setSendWhatsAppAfterSave(e.target.checked)} />}
              label="Send WhatsApp after saving"
            />

            {isTransactionSaved && mobileToSend ? (
              <Button
                type="button"
                variant="contained"
                startIcon={<SendRoundedIcon />}
                onClick={() => sendWhatsApp()}
                disabled={isSendingWhatsApp}
              >
                {isSendingWhatsApp ? 'Sending WhatsApp...' : 'Send WhatsApp Opening Balance'}
              </Button>
            ) : null}
          </Stack>
        </Paper>
      </FullscreenAddFormLayout>
    </>
  );
}
