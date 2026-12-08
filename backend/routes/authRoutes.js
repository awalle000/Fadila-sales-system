import express from 'express';
import {
  login,
  logout,
  getMe,
  register,
  getUsers,
  updateUserById,
  resetUserPassword,
  deleteUserById,
  toggleStatus
} from '../controllers/authController.js';
import { protect } from '../middleware/authMiddleware.js';
import { ceoOnly } from '../middleware/roleMiddleware.js';
import { loginLimiter } from '../middleware/security.js';
import {
  validateLogin,
  validateUserRegistration,
  validateUserUpdate,
  validatePasswordReset
} from '../middleware/validation.js';

const router = express.Router();

// Public routes with rate limiting
router.post('/login', loginLimiter, validateLogin, login);

// Protected routes
router.post('/logout', protect, logout);
router.get('/me', protect, getMe);

// CEO only routes
router.post('/register', protect, ceoOnly, validateUserRegistration, register);
router.get('/users', protect, ceoOnly, getUsers);
router.put('/users/:id', protect, ceoOnly, validateUserUpdate, updateUserById);
router.delete('/users/:id', protect, ceoOnly, deleteUserById);
router.patch('/users/:id/toggle-status', protect, ceoOnly, toggleStatus);
router.patch('/users/:id/reset-password', protect, ceoOnly, validatePasswordReset, resetUserPassword);

export default router;
