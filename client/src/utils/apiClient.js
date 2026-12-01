// src/utils/apiClient.js
import axios from 'axios';

// Get the base URL from your environment variables
// [Hydrogen 4] Use relative same-origin fallback behind Caddy when VITE_BACKEND_URL is omitted (removed old byocdialer fallback)
// Original: const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || 'https://byocdialer.nksny.com'; // Changed for local testing
const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || '';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json', // Most of your requests will likely be JSON
  },
});

// Add a request interceptor to attach the token to every outgoing request
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token'); // Retrieve the token from localStorage
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
      // console.log('Axios Interceptor: Attaching token to request:', token); // Keep this for debugging, or remove later
    } else {
      // console.log('Axios Interceptor: No token found for request.'); // Keep for debugging
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Optional: Add a response interceptor to handle 401s and 403s globally
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      console.error('API Client: Unauthorized (401). Redirecting to login.');
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/auth-login';
    }

    if (error.response && error.response.status === 403) {
      const data = error.response.data || {};

      if (data.code === 'PAYMENT_REQUIRED') {
        // Subscription payment overdue — show payment required screen
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = `/auth-login?reason=payment_required&status=${data.subscriptionStatus || 'past_due'}`;
      } else if (data.code === 'ACCOUNT_SUSPENDED') {
        // Manually suspended by super admin
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/auth-login?reason=suspended';
      }
    }

    return Promise.reject(error);
  }
);


export default apiClient;