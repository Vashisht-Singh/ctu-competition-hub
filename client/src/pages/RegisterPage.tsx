import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { ArrowLeft, ShieldCheck, Mail, KeyRound, RefreshCw } from 'lucide-react';

export const RegisterPage: React.FC = () => {
  const { showToast } = useNotification();
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state || {}) as { maskedEmail?: string; devOtp?: string; step?: 1 | 2 };

  const [step, setStep] = useState<1 | 2>(navState.step || 1);
  const [employeeId, setEmployeeId] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [maskedEmail, setMaskedEmail] = useState(navState.maskedEmail || '');
  const [devOtpHint, setDevOtpHint] = useState(navState.devOtp || '');
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleVerifyCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res: any = await api.verifyActivationCredentials({
        employeeId: employeeId.trim(),
        temporaryPassword,
      });

      if (res.success && res.data) {
        setSession(res.data.user, res.data.token);
        setMaskedEmail(res.data.maskedEmail || '');
        setDevOtpHint(res.data.devOtp || '');
        setCooldown(60);
        setStep(2);
        showToast(res.message || 'Verification OTP sent to your university email.', 'success');
      } else {
        showToast(res.message || 'Invalid Employee ID or temporary password.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Activation failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res: any = await api.verifyActivationOtp(otp.trim());
      if (res.success && res.data) {
        setSession(res.data.user, res.data.token);
        showToast('Email verification successful!', 'success');
        if (res.requiresPasswordChange || res.data.user?.mustChangePassword) {
          navigate('/change-password', { replace: true });
        } else {
          navigate('/', { replace: true });
        }
      } else {
        showToast(res.message || 'Invalid OTP.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'OTP verification failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0) return;
    setLoading(true);
    try {
      const res: any = await api.resendActivationOtp();
      if (res.success) {
        setCooldown(60);
        if (res.data?.devOtp) setDevOtpHint(res.data.devOtp);
        showToast(res.message || 'New OTP sent.', 'success');
      } else {
        if (res.cooldownRemainingSeconds) setCooldown(res.cooldownRemainingSeconds);
        showToast(res.message || 'Please wait before requesting another OTP.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to resend OTP.', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center space-y-1">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
        </Link>
        <div className="mx-auto w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-lg shadow-blue-600/20 mb-3">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
          Authorized Employee Activation
        </h2>
        <p className="text-xs text-slate-500 max-w-sm mx-auto">
          Registration is restricted to university employees provisioned by the Technical System Administrator.
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 shadow-xl rounded-3xl border border-slate-200 sm:px-8">
          {/* Step Indicator */}
          <div className="flex items-center justify-between mb-6 text-[11px] font-bold">
            <span className={`px-3 py-1 rounded-full ${step === 1 ? 'bg-blue-600 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
              1. Employee Credentials
            </span>
            <span className="h-px flex-1 bg-slate-200 mx-2" />
            <span className={`px-3 py-1 rounded-full ${step === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
              2. Email OTP Verify
            </span>
          </div>

          {step === 1 ? (
            <form onSubmit={handleVerifyCredentials} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">University Employee ID *</label>
                <input
                  type="text"
                  required
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  placeholder="e.g. CTU-EMP-101"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Temporary Password *</label>
                <input
                  type="password"
                  required
                  value={temporaryPassword}
                  onChange={(e) => setTemporaryPassword(e.target.value)}
                  placeholder="Enter temporary password provided by university"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
              >
                <KeyRound className="w-4 h-4" />
                {loading ? 'Verifying...' : 'Verify & Send Email OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">OTP Sent to Official Email</p>
                  <p className="mt-0.5 text-blue-700">
                    Enter the 6-digit verification code sent to <strong className="font-mono">{maskedEmail || 'your university email'}</strong>. Expires in 10 minutes.
                  </p>
                  {devOtpHint && (
                    <p className="mt-1.5 text-[11px] font-mono bg-white/80 px-2 py-1 rounded border border-blue-200">
                      Dev SMTP Test Mode OTP: <strong>{devOtpHint}</strong>
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">6-Digit Verification OTP *</label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter 6-digit OTP"
                  className="w-full px-3.5 py-2.5 text-center tracking-[0.4em] font-mono text-lg font-bold rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
              >
                {loading ? 'Verifying OTP...' : 'Verify Email & Continue'}
              </button>

              <div className="flex items-center justify-between pt-2 text-xs">
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={cooldown > 0 || loading}
                  className="inline-flex items-center gap-1.5 font-semibold text-blue-600 hover:text-blue-700 disabled:text-slate-400"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}
                </button>
                <span className="text-slate-400">Max 5 attempts</span>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
