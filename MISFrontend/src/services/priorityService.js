import axios from '../apiClient.js';

export const fetchPriorities = () => axios.get('/api/priority/GetPriorityList');
export const deletePriority = (priorityId) => axios.delete(`/api/priority/DeletePriority/${priorityId}`);
export const fetchPriorityById = (priorityId) => axios.get(`/api/priority/${priorityId}`);
export const updatePriority = (priorityId, payload) => axios.put(`/api/priority/update/${priorityId}`, payload);
