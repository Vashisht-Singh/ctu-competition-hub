import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { Lock, CheckCircle2, AlertCircle, LogOut } from 'lucide-react';

export const ChangePasswordPage: React.FC = () => {
  const { user, setSession, logout } = useAuth();
  const { showToast } = useNotification();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const checks = {
    length: newPassword.length >= 8,
    upper: /[A-Z]/.test(newPassword),
    lower: /[a-z]/.test(newPassword),
    number: /[0-9]/.test(newPassword),
    special: /[^A-Za-z0-9]/.test(newPassword),
    match: newPassword.length > 0 && newPassword === confirmPassword,
  };

  const allValid = Object.values(checks).every(Boolean) && currentPassword.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allValid) {
      showToast('Please satisfy all password strength requirements.', 'error');
      return;
    }

    setLoading(true);
    try {
      const res: any = await api.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });

      if (res.success && res.data) {
        setSession(res.data.user, res.data.token);
        showToast('Password updated successfully! Welcome to CTU Hub.', 'success');
        navigate('/', { replace: true });
      } else {
        showToast(res.message || 'Failed to update password.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Password change failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center space-y-1">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-600 text-white flex items-center justify-center shadow-lg shadow-amber-600/20 mb-3">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
          Mandatory Password Update
        </h2>
        <p className="text-xs text-slate-500">
          Signed in as <strong className="text-slate-700">{user?.name || user?.employeeId}</strong>. You must change your temporary password before accessing your dashboard.
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 shadow-xl rounded-3xl border border-slate-200 sm:px-8">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Current Temporary Password *</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current temporary password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">New Personal Password *</label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password *</label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300"
              />
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-1.5 text-[11px]">
              {[
                ['At least 8 chars', checks.length],
                ['Uppercase (A-Z)', checks.upper],
                ['Lowercase (a-z)', checks.lower],
                ['Number (0-9)', checks.number],
                ['Special char (!@#)', checks.special],
                ['Passwords match', checks.match],
              ].map(([label, ok]) => (
                <div key={String(label)} className={`flex items-center gap-1.5 ${ok ? 'text-emerald-700 font-semibold' : 'text-slate-400'}`}>
                  {ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                  <span>{label}</span>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading || !allValid}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
            >
              {loading ? 'Updating Password...' : 'Save New Password & Continue'}
            </button>

            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/login');
              }}
              className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
