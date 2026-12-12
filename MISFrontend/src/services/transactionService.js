import axios from '../apiClient.js';

export const fetchTransactions = () => axios.get('/api/transaction');
export const addTransaction = (payload, config) => axios.post('/api/transaction/addTransaction', payload, config);
export const sendTaskMessage = (payload) => axios.post('/api/usertasks/send-message', payload);
