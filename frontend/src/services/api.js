import axios from 'axios';

export const resolveBaseURL = (env = import.meta.env) => {
  const rawUrl = env?.VITE_API_URL ? String(env.VITE_API_URL).trim().replace(/\/+$/, '') : '';
  if (rawUrl) {
    return rawUrl;
  }

  if (env?.PROD) {
    throw new Error(
      'VITE_API_URL environment variable is required in production builds.'
    );
  }

  return '/api';
};

const getBaseURL = () => resolveBaseURL(import.meta.env);

const api = axios.create({
  baseURL: getBaseURL(),
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true,
  timeout: 30000
});

// Request interceptor to add token
api.interceptors.request.use(
  (config) => {
    const token = sessionStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    if (import.meta.env.DEV) {
      console.log(`API Request: ${config.method.toUpperCase()} ${config.baseURL}${config.url}`);
    }

    return config;
  },
  (error) => {
    console.error('API Request Error:', error);
    return Promise.reject(error);
  }
);

// Response interceptor to handle errors
api.interceptors.response.use(
  (response) => {
    if (import.meta.env.DEV) {
      console.log(`API Response: ${response.config.method.toUpperCase()} ${response.config.url} - Status: ${response.status}`);
    }
    return response;
  },
  (error) => {
    if (!error.response) {
      console.error('Network Error:', error.message);
      return Promise.reject({
        message: 'Network error. Please check your internet connection.'
      });
    }

    if (error.response?.status === 401) {
      sessionStorage.removeItem('token');
      sessionStorage.removeItem('user');
      sessionStorage.removeItem('loginLogId');

      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }

    if (import.meta.env.DEV) {
      console.error('API Error:', {
        url: error.config?.url,
        method: error.config?.method,
        status: error.response?.status,
        message: error.response?.data?.message || error.message
      });
    }

    return Promise.reject(error);
  }
);

export const checkAPIHealth = async () => {
  try {
    const response = await axios.get(`${getBaseURL().replace(/\/api$/, '')}/health`, {
      timeout: 5000
    });
    return response.data?.status === 'healthy';
  } catch (error) {
    console.error('❌ API Health Check Failed:', error.message);
    return false;
  }
};

export default api;
