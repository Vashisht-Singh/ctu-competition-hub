import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { School } from '../types';
import { ArrowLeft, ShieldCheck, Mail, KeyRound, RefreshCw, Globe2, GraduationCap } from 'lucide-react';

export const RegisterPage: React.FC = () => {
  const { showToast } = useNotification();
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state || {}) as {
    maskedEmail?: string;
    devOtp?: string;
    step?: 1 | 2;
    mode?: 'employee' | 'student' | 'external';
  };

  const [mode, setMode] = useState<'employee' | 'student' | 'external'>(navState.mode || 'employee');
  const [step, setStep] = useState<1 | 2>(navState.step || 1);

  // Employee activation state
  const [employeeId, setEmployeeId] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');

  // Internal CTU student state
  const [schools, setSchools] = useState<School[]>([]);
  const [stuName, setStuName] = useState('');
  const [stuEmail, setStuEmail] = useState('');
  const [stuSchoolId, setStuSchoolId] = useState('');
  const [stuDepartment, setStuDepartment] = useState('');
  const [stuProgramme, setStuProgramme] = useState('');
  const [stuSemester, setStuSemester] = useState(1);
  const [stuRegNo, setStuRegNo] = useState('');
  const [stuPhone, setStuPhone] = useState('');
  const [stuPassword, setStuPassword] = useState('');

  // External All-India participant state
  const [extName, setExtName] = useState('');
  const [extEmail, setExtEmail] = useState('');
  const [extUniversity, setExtUniversity] = useState('');
  const [extCity, setExtCity] = useState('');
  const [extState, setExtState] = useState('');
  const [extRegNo, setExtRegNo] = useState('');
  const [extPhone, setExtPhone] = useState('');
  const [extPassword, setExtPassword] = useState('');

  // Shared OTP state
  const [maskedEmail, setMaskedEmail] = useState(navState.maskedEmail || '');
  const [devOtpHint, setDevOtpHint] = useState(navState.devOtp || '');
  const [otp, setOtp] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.getSchools().then((res) => {
      if (res.success && res.data && res.data.length > 0) {
        setSchools(res.data);
        setStuSchoolId(res.data[0]._id);
      }
    }).catch(() => {});
  }, []);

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

  const handleInternalStudentRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res: any = await api.registerInternalStudent({
        name: stuName.trim(),
        email: stuEmail.trim(),
        password: stuPassword,
        schoolId: stuSchoolId,
        department: stuDepartment.trim(),
        programme: stuProgramme.trim(),
        semester: stuSemester,
        registrationNumber: stuRegNo.trim(),
        phone: stuPhone.trim(),
      });

      if (res.success && res.data) {
        setSession(res.data.user, res.data.token);
        setMaskedEmail(res.data.maskedEmail || '');
        setDevOtpHint(res.data.devOtp || '');
        setCooldown(60);
        setStep(2);
        showToast(res.message || 'Verification OTP sent to your email!', 'success');
      } else {
        showToast(res.message || 'Registration failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Student registration failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleExternalRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res: any = await api.registerExternalParticipant({
        name: extName.trim(),
        email: extEmail.trim(),
        password: extPassword,
        universityName: extUniversity.trim(),
        city: extCity.trim(),
        state: extState.trim(),
        registrationNumber: extRegNo.trim(),
        phone: extPhone.trim(),
      });

      if (res.success && res.data) {
        setSession(res.data.user, res.data.token);
        setMaskedEmail(res.data.maskedEmail || '');
        setDevOtpHint(res.data.devOtp || '');
        setCooldown(60);
        setStep(2);
        showToast(res.message || 'Verification OTP sent to your email!', 'success');
      } else {
        showToast(res.message || 'Registration failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'External registration failed.', 'error');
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
          navigate('/student/dashboard', { replace: true });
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
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-xl text-center space-y-1">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 mb-2">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
        </Link>
        <div
          className={`mx-auto w-12 h-12 rounded-2xl text-white flex items-center justify-center shadow-lg mb-3 ${
            mode === 'employee'
              ? 'bg-blue-600 shadow-blue-600/20'
              : mode === 'student'
              ? 'bg-indigo-600 shadow-indigo-600/20'
              : 'bg-emerald-600 shadow-emerald-600/20'
          }`}
        >
          {mode === 'employee' ? (
            <ShieldCheck className="w-6 h-6" />
          ) : mode === 'student' ? (
            <GraduationCap className="w-6 h-6" />
          ) : (
            <Globe2 className="w-6 h-6" />
          )}
        </div>
        <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
          {mode === 'employee'
            ? 'CTU Employee Account Activation'
            : mode === 'student'
            ? 'CTU Internal Student Registration'
            : 'External All-India Participant Registration'}
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          {mode === 'employee'
            ? 'Restricted to CT University employees provisioned by the Technical System Administrator.'
            : mode === 'student'
            ? 'For CT University students participating in campus, school, and inter-university competitions.'
            : 'For students from other universities across India participating in CTU Open & Inter-University competitions.'}
        </p>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-xl">
        <div className="bg-white py-7 px-6 shadow-xl rounded-3xl border border-slate-200 sm:px-8">
          {/* 3-Mode Switcher (before OTP step) */}
          {step === 1 && (
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 mb-6">
              <button
                type="button"
                onClick={() => setMode('employee')}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold transition-all ${
                  mode === 'employee' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                CTU Employee
              </button>
              <button
                type="button"
                onClick={() => setMode('student')}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold transition-all ${
                  mode === 'student' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                CTU Student
              </button>
              <button
                type="button"
                onClick={() => setMode('external')}
                className={`py-2 px-2 rounded-xl text-[11px] font-bold transition-all ${
                  mode === 'external' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All-India External
              </button>
            </div>
          )}

          {/* Step Indicator */}
          <div className="flex items-center justify-between mb-6 text-[11px] font-bold">
            <span className={`px-3 py-1 rounded-full ${step === 1 ? 'bg-blue-600 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
              1. {mode === 'employee' ? 'Employee Credentials' : mode === 'student' ? 'CTU Student Details' : 'External Details'}
            </span>
            <span className="h-px flex-1 bg-slate-200 mx-2" />
            <span className={`px-3 py-1 rounded-full ${step === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
              2. Email OTP Verify
            </span>
          </div>

          {step === 1 && mode === 'employee' && (
            <form onSubmit={handleVerifyCredentials} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">University Employee ID *</label>
                <input
                  type="text"
                  required
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  placeholder="e.g. CTU-EMP-2026"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300"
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
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300"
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
          )}

          {step === 1 && mode === 'student' && (
            <form onSubmit={handleInternalStudentRegister} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={stuName}
                    onChange={(e) => setStuName(e.target.value)}
                    placeholder="e.g. Jaspreet Kaur"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">CTU Reg No / Roll No *</label>
                  <input
                    type="text"
                    required
                    value={stuRegNo}
                    onChange={(e) => setStuRegNo(e.target.value)}
                    placeholder="e.g. CTU2024CSE089"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">CTU Email *</label>
                  <input
                    type="email"
                    required
                    value={stuEmail}
                    onChange={(e) => setStuEmail(e.target.value)}
                    placeholder="student@ctuniversity.in"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">CTU School *</label>
                  <select
                    required
                    value={stuSchoolId}
                    onChange={(e) => setStuSchoolId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                  >
                    {schools.map((s) => (
                      <option key={s._id} value={s._id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={stuDepartment}
                    onChange={(e) => setStuDepartment(e.target.value)}
                    placeholder="e.g. CSE"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Programme</label>
                  <input
                    type="text"
                    value={stuProgramme}
                    onChange={(e) => setStuProgramme(e.target.value)}
                    placeholder="e.g. B.Tech CSE"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Semester</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={stuSemester}
                    onChange={(e) => setStuSemester(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={stuPhone}
                    onChange={(e) => setStuPhone(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Create Password *</label>
                  <input
                    type="password"
                    required
                    value={stuPassword}
                    onChange={(e) => setStuPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower, # & symbol"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
              >
                <GraduationCap className="w-4 h-4" />
                {loading ? 'Sending OTP...' : 'Register CTU Student & Verify Email'}
              </button>
            </form>
          )}

          {step === 1 && mode === 'external' && (
            <form onSubmit={handleExternalRegister} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={extName}
                    onChange={(e) => setExtName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    value={extEmail}
                    onChange={(e) => setExtEmail(e.target.value)}
                    placeholder="student@university.edu"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">University / College Name *</label>
                <input
                  type="text"
                  required
                  value={extUniversity}
                  onChange={(e) => setExtUniversity(e.target.value)}
                  placeholder="e.g. Panjab University, Chandigarh"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={extCity}
                    onChange={(e) => setExtCity(e.target.value)}
                    placeholder="e.g. Chandigarh"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={extState}
                    onChange={(e) => setExtState(e.target.value)}
                    placeholder="e.g. Punjab"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">College Roll / Reg No</label>
                  <input
                    type="text"
                    value={extRegNo}
                    onChange={(e) => setExtRegNo(e.target.value)}
                    placeholder="e.g. PU2026CS042"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={extPhone}
                    onChange={(e) => setExtPhone(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Create Password *</label>
                <input
                  type="password"
                  required
                  value={extPassword}
                  onChange={(e) => setExtPassword(e.target.value)}
                  placeholder="Min 8 chars, upper, lower, number, special char"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
              >
                <Globe2 className="w-4 h-4" />
                {loading ? 'Sending OTP...' : 'Register & Verify Email via OTP'}
              </button>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">OTP Sent to Email</p>
                  <p className="mt-0.5 text-blue-700">
                    Enter the 6-digit verification code sent to <strong className="font-mono">{maskedEmail || 'your email'}</strong>. Expires in 10 minutes.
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
                  className="w-full px-3.5 py-2.5 text-center tracking-[0.4em] font-mono text-lg font-bold rounded-xl border border-slate-300"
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
