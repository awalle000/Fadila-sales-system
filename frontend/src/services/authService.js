import api from './api.js';

export const login = async (email, password) => {
  const response = await api.post('/auth/login', { email, password });
  const { token, loginLogId, user } = response.data;

  sessionStorage.setItem('token', token);
  sessionStorage.setItem('user', JSON.stringify(user));
  if (loginLogId) {
    sessionStorage.setItem('loginLogId', loginLogId);
  }

  return user;
};

export const logout = async () => {
  try {
    const loginLogId = sessionStorage.getItem('loginLogId');
    await api.post('/auth/logout', { loginLogId });
  } catch (error) {
    console.error('Logout API error:', error);
  } finally {
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('loginLogId');
  }
};

export const getCurrentUser = async () => {
  try {
    const response = await api.get('/auth/me');
    return response.data;
  } catch (error) {
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('loginLogId');
    throw error;
  }
};

export const register = async (userData) => {
  const response = await api.post('/auth/register', userData);
  return response.data;
};

export const getAllUsers = async () => {
  const response = await api.get('/auth/users');
  return response.data;
};

export const createUser = async (userData) => {
  const response = await api.post('/auth/register', userData);
  return response.data;
};

export const updateUser = async (userId, userData) => {
  const response = await api.put(`/auth/users/${userId}`, userData);
  return response.data;
};

export const deleteUser = async (userId) => {
  const response = await api.delete(`/auth/users/${userId}`);
  return response.data;
};

export const toggleUserStatus = async (userId) => {
  const response = await api.patch(`/auth/users/${userId}/toggle-status`);
  return response.data;
};

export const resetUserPassword = async (userId, newPassword) => {
  const response = await api.patch(`/auth/users/${userId}/reset-password`, {
    newPassword
  });
  return response.data;
};
