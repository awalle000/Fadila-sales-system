import { useState, useEffect, useCallback } from 'react';
import {
  getAllUsers,
  createUser,
  updateUser,
  resetUserPassword,
  toggleUserStatus,
  deleteUser
} from '../../../services/authService';
import { useAuth } from '../../../hooks/useAuth';
import Button from '../../../components/common/Button/Button';
import Input from '../../../components/common/Input/Input';
import Modal from '../../../components/common/Modal/Modal';
import Loader from '../../../components/common/Loader/Loader';
import { formatDate } from '../../../utils/formatDate';
import toast from 'react-hot-toast';
import './UserManagement.css';

const UserManagement = () => {
  const { user: currentUser } = useAuth();
  const currentUserId = currentUser?._id || currentUser?.id;

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [resetTargetUser, setResetTargetUser] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    role: 'manager'
  });

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getAllUsers();
      setUsers(data);
    } catch (err) {
      console.error('Failed to load users:', err);
      toast.error('Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getAllUsers()
      .then((data) => {
        if (active) setUsers(data);
      })
      .catch((err) => {
        if (active) {
          console.error('Failed to load users:', err);
          toast.error('Failed to load users');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAddUser = async (e) => {
    e.preventDefault();
    setSaving(true);

    try {
      await createUser(formData);
      toast.success('User created successfully!');
      setShowAddModal(false);
      setFormData({ name: '', email: '', password: '', role: 'manager' });
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create user');
    } finally {
      setSaving(false);
    }
  };

  const handleEditUser = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setSaving(true);

    try {
      await updateUser(editingUser._id, {
        name: editingUser.name,
        email: editingUser.email,
        role: editingUser.role
      });
      toast.success('User updated successfully!');
      setEditingUser(null);
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update user');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    setSaving(true);

    try {
      await resetUserPassword(resetTargetUser._id, newPassword);
      toast.success(`Password reset for ${resetTargetUser.name}`);
      setResetTargetUser(null);
      setNewPassword('');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to reset password');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (userId, isActive) => {
    try {
      await toggleUserStatus(userId);
      toast.success(`User ${isActive ? 'deactivated' : 'activated'} successfully!`);
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to update user status');
    }
  };

  const handleDeleteUser = async (userId, userName) => {
    if (!window.confirm(`Are you sure you want to delete "${userName}"? This action cannot be undone.`)) {
      return;
    }

    try {
      await deleteUser(userId);
      toast.success('User deleted successfully!');
      fetchUsers();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to delete user');
    }
  };

  if (loading) {
    return <Loader fullScreen />;
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">👥 User Management</h1>
          <p className="page-subtitle">Manage system users and permissions</p>
        </div>
        <Button variant="primary" onClick={() => setShowAddModal(true)}>
          + Add User
        </Button>
      </div>

      <div className="users-stats">
        <div className="stat-card">
          <div className="stat-icon">👥</div>
          <div className="stat-content">
            <h3>Total Users</h3>
            <div className="stat-value">{users.length}</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">👔</div>
          <div className="stat-content">
            <h3>CEOs</h3>
            <div className="stat-value">{users.filter((u) => u.role === 'ceo').length}</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">👨‍💼</div>
          <div className="stat-content">
            <h3>Managers</h3>
            <div className="stat-value">{users.filter((u) => u.role === 'manager').length}</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">✅</div>
          <div className="stat-content">
            <h3>Active Users</h3>
            <div className="stat-value">{users.filter((u) => u.isActive).length}</div>
          </div>
        </div>
      </div>

      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user._id}>
                <td className="user-name">
                  {user.name}
                  {user._id === currentUserId && (
                    <span className="current-user-badge">You</span>
                  )}
                </td>
                <td>{user.email}</td>
                <td>
                  <span className={`role-badge ${user.role}`}>
                    {user.role === 'ceo' ? '👔 CEO' : '👨‍💼 Manager'}
                  </span>
                </td>
                <td>
                  <span className={`status-badge ${user.isActive ? 'active' : 'inactive'}`}>
                    {user.isActive ? '✅ Active' : '⛔ Inactive'}
                  </span>
                </td>
                <td>{formatDate(user.createdAt)}</td>
                <td>
                  <div className="action-buttons">
                    <button
                      className="btn-action"
                      onClick={() => setEditingUser({ ...user })}
                    >
                      Edit
                    </button>
                    <button
                      className="btn-action"
                      onClick={() => {
                        setResetTargetUser(user);
                        setNewPassword('');
                      }}
                    >
                      Reset Password
                    </button>
                    {user._id !== currentUserId && (
                      <>
                        <button
                          className={`btn-action ${user.isActive ? 'deactivate' : 'activate'}`}
                          onClick={() => handleToggleStatus(user._id, user.isActive)}
                        >
                          {user.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          className="btn-action delete"
                          onClick={() => handleDeleteUser(user._id, user.name)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Add New User"
        size="medium"
      >
        <form onSubmit={handleAddUser}>
          <Input
            label="Full Name"
            type="text"
            name="name"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder="Enter full name"
            required
          />

          <Input
            label="Email Address"
            type="email"
            name="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            placeholder="Enter email address"
            required
          />

          <Input
            label="Password"
            type="password"
            name="password"
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            placeholder="Min 8 chars: upper, lower, number, symbol"
            required
          />

          <div className="input-group">
            <label htmlFor="role" className="input-label">
              Role <span className="required">*</span>
            </label>
            <select
              id="role"
              name="role"
              value={formData.role}
              onChange={(e) => setFormData({ ...formData, role: e.target.value })}
              className="input-field"
              required
            >
              <option value="manager">Manager</option>
              <option value="ceo">CEO</option>
            </select>
          </div>

          <div className="modal-actions">
            <Button type="button" variant="secondary" onClick={() => setShowAddModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="success" loading={saving}>
              Create User
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title="Edit User"
        size="medium"
      >
        {editingUser && (
          <form onSubmit={handleEditUser}>
            <Input
              label="Full Name"
              type="text"
              name="edit-name"
              value={editingUser.name}
              onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
              required
            />

            <Input
              label="Email Address"
              type="email"
              name="edit-email"
              value={editingUser.email}
              onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
              required
            />

            {editingUser._id !== currentUserId && (
              <div className="input-group">
                <label htmlFor="edit-role" className="input-label">
                  Role <span className="required">*</span>
                </label>
                <select
                  id="edit-role"
                  value={editingUser.role}
                  onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value })}
                  className="input-field"
                  required
                >
                  <option value="manager">Manager</option>
                  <option value="ceo">CEO</option>
                </select>
              </div>
            )}

            <div className="modal-actions">
              <Button type="button" variant="secondary" onClick={() => setEditingUser(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="success" loading={saving}>
                Save Changes
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(resetTargetUser)}
        onClose={() => setResetTargetUser(null)}
        title={`Reset Password${resetTargetUser ? ` - ${resetTargetUser.name}` : ''}`}
        size="small"
      >
        <form onSubmit={handleResetPassword}>
          <Input
            label="New Strong Password"
            type="password"
            name="reset-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min 8 chars: upper, lower, number, symbol"
            required
          />
          <div className="modal-actions">
            <Button type="button" variant="secondary" onClick={() => setResetTargetUser(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              Reset Password
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default UserManagement;
