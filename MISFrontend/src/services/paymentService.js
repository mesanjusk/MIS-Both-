import axios from '../apiClient.js';

export const fetchPayments = () => axios.get('/api/payment_mode/GetPaymentList');
export const fetchPaymentById = (paymentId) => axios.get(`/api/payment_mode/${paymentId}`);
export const updatePayment = (paymentId, payload) => axios.put(`/api/payment_mode/update/${paymentId}`, payload);
export const addPayment = (payload) => axios.post('/api/payment_mode/addPayment', payload);
export const deletePayment = (paymentId) => axios.delete(`/api/payment_mode/DeletePayment/${paymentId}`);
