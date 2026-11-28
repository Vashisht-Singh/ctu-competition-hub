import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { useNotification } from '../../context/NotificationContext';
import { UserRole } from '../../types';
import {
  Upload,
  Users,
  Mail,
  Settings,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  ShieldAlert,
  Search,
} from 'lucide-react';

const ASSIGNABLE_ROLES = [
  UserRole.FACULTY,
  UserRole.HOD,
  UserRole.ADMIN_OFFICE,
  UserRole.DSW_ADMIN,
  UserRole.VICE_CHANCELLOR,
  UserRole.TECH_ADMIN,
  UserRole.HOS,
  UserRole.CULTURAL_COORDINATOR,
  UserRole.JUDGE,
];

export const TechAdminDashboard: React.FC = () => {
  const { showToast } = useNotification();
  const [activeTab, setActiveTab] = useState<'import' | 'employees' | 'smtp' | 'logs'>('import');

  // Import state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<any>(null);
  const [importSummary, setImportSummary] = useState<any>(null);
  const [uploading, setUploading] = useState(false);

  // Employees state
  const [employees, setEmployees] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingEmployees, setLoadingEmployees] = useState(false);

  // SMTP state
  const [smtp, setSmtp] = useState({
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    user: '',
    password: '',
    from: '',
    testMode: true,
    hasPassword: false,
  });
  const [savingSmtp, setSavingSmtp] = useState(false);

  // Email Logs state
  const [emailLogs, setEmailLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (activeTab === 'employees') loadEmployees();
    if (activeTab === 'smtp') loadSmtp();
    if (activeTab === 'logs') loadEmailLogs();
  }, [activeTab]);

  const loadEmployees = async () => {
    setLoadingEmployees(true);
    try {
      const res = await api.getTechAdminEmployees({ search: searchTerm });
      if (res.success && res.data) setEmployees(res.data);
    } catch (err: any) {
      showToast(err.message || 'Failed to load employees', 'error');
    } finally {
      setLoadingEmployees(false);
    }
  };

  const loadSmtp = async () => {
    try {
      const res = await api.getSmtpConfig();
      if (res.success && res.data) {
        setSmtp((prev) => ({ ...prev, ...res.data, password: '' }));
      }
    } catch {
      // ignore
    }
  };

  const loadEmailLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await api.getEmailLogs();
      if (res.success && res.data) setEmailLogs(res.data);
    } catch {
      // ignore
    } finally {
      setLoadingLogs(false);
    }
  };

  const handlePreview = async () => {
    if (!selectedFile) {
      showToast('Please select a .csv or .xlsx file first.', 'error');
      return;
    }
    setUploading(true);
    setImportSummary(null);
    try {
      const res = await api.previewEmployeeImport(selectedFile);
      if (res.success && res.data) {
        setPreviewData(res.data);
        showToast('File parsed and validated. Review preview below.', 'success');
      } else {
        showToast(res.message || 'Preview failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Preview failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCommitImport = async () => {
    if (!selectedFile) return;
    setUploading(true);
    try {
      const res = await api.commitEmployeeImport(selectedFile);
      if (res.success && res.data) {
        setImportSummary(res.data);
        showToast(res.message || 'Import completed!', 'success');
      } else {
        showToast(res.message || 'Import failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Import failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const downloadCsvString = (csvText: string, filename: string) => {
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRoleChange = async (userId: string, role: string) => {
    try {
      const res = await api.updateEmployeeRole(userId, role);
      if (res.success) {
        showToast('Role updated.', 'success');
        loadEmployees();
      } else {
        showToast(res.message || 'Failed to update role', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to update role', 'error');
    }
  };

  const handleToggleStatus = async (userId: string, currentActive: boolean) => {
    try {
      const res = await api.updateEmployeeStatus(userId, !currentActive);
      if (res.success) {
        showToast(res.message || 'Status updated.', 'success');
        loadEmployees();
      } else {
        showToast(res.message || 'Failed to update status', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to update status', 'error');
    }
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSmtp(true);
    try {
      const res = await api.updateSmtpConfig(smtp);
      if (res.success) {
        showToast('SMTP configuration saved.', 'success');
        loadSmtp();
      } else {
        showToast(res.message || 'Failed to save SMTP settings', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Save failed', 'error');
    } finally {
      setSavingSmtp(false);
    }
  };

  const handleRetryEmail = async (logId: string) => {
    try {
      const res = await api.retryEmailLog(logId);
      if (res.success) {
        showToast(res.message || 'Email retried.', 'success');
      } else {
        showToast(res.message || 'Retry failed.', 'error');
      }
      loadEmailLogs();
    } catch (err: any) {
      showToast(err.message || 'Retry failed.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Technical System Administration
            </h1>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-rose-100 text-rose-800">
              TECH_ADMIN
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Controlled CSV/Excel employee provisioning, role assignment, free SMTP email settings, and delivery logs.
          </p>
        </div>

        <Link
          to="/audit-logs"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
        >
          <ShieldAlert className="w-4 h-4 text-rose-600" />
          View System Audit Logs
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'import', label: 'CSV / Excel Import', icon: Upload },
          { id: 'employees', label: 'Employee Directory', icon: Users },
          { id: 'smtp', label: 'SMTP Settings', icon: Settings },
          { id: 'logs', label: 'Email Logs', icon: Mail },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                active ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: CSV / Excel Import */}
      {activeTab === 'import' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Upload Authorized Employee Roster (.csv or .xlsx)</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Required columns: Employee ID, Full Name, Official Email, Designation, Department, Assigned Role, Temporary Password
                </p>
              </div>
              <a
                href={api.getEmployeeTemplateUrl()}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 shrink-0"
              >
                <Download className="w-3.5 h-3.5" /> Download Sample .xlsx
              </a>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => {
                  setSelectedFile(e.target.files?.[0] || null);
                  setPreviewData(null);
                  setImportSummary(null);
                }}
                className="flex-1 text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 border border-slate-200 rounded-xl p-1.5"
              />
              <button
                type="button"
                onClick={handlePreview}
                disabled={!selectedFile || uploading}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {uploading ? 'Processing...' : 'Preview & Validate'}
              </button>
              {previewData && previewData.summary?.validRecords > 0 && (
                <button
                  type="button"
                  onClick={handleCommitImport}
                  disabled={uploading}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  Import {previewData.summary.validRecords} Valid Record(s)
                </button>
              )}
            </div>
          </div>

          {importSummary && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 text-xs text-emerald-900">
                <p className="font-bold text-sm">Import Completed</p>
                <p>
                  Total: <strong>{importSummary.summary.totalRecords}</strong> | Imported:{' '}
                  <strong>{importSummary.summary.importedCount}</strong> | Duplicates:{' '}
                  <strong>{importSummary.summary.duplicateRecords}</strong> | Invalid:{' '}
                  <strong>{importSummary.summary.invalidRecords}</strong> | Failed:{' '}
                  <strong>{importSummary.summary.failedCount}</strong>
                </p>
              </div>
              {importSummary.errorReportCsv && (
                <button
                  type="button"
                  onClick={() => downloadCsvString(importSummary.errorReportCsv, 'employee_import_errors.csv')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-emerald-300 text-xs font-bold text-emerald-800"
                >
                  <Download className="w-3.5 h-3.5" /> Download Error Report
                </button>
              )}
            </div>
          )}

          {previewData && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
                <div className="flex flex-wrap gap-3 text-xs font-bold">
                  <span className="text-slate-700">Total: {previewData.summary.totalRecords}</span>
                  <span className="text-emerald-700">Valid: {previewData.summary.validRecords}</span>
                  <span className="text-amber-700">Duplicate: {previewData.summary.duplicateRecords}</span>
                  <span className="text-rose-700">Invalid: {previewData.summary.invalidRecords}</span>
                </div>
                {previewData.errorReportCsv && (
                  <button
                    type="button"
                    onClick={() => downloadCsvString(previewData.errorReportCsv, 'preview_errors.csv')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Error CSV
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="px-4 py-2.5">Row</th>
                      <th className="px-4 py-2.5">Employee ID</th>
                      <th className="px-4 py-2.5">Full Name</th>
                      <th className="px-4 py-2.5">Official Email</th>
                      <th className="px-4 py-2.5">Department</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewData.rows.map((r: any) => (
                      <tr key={r.rowNumber}>
                        <td className="px-4 py-2.5 font-mono">{r.rowNumber}</td>
                        <td className="px-4 py-2.5 font-semibold">{r.employeeId || '—'}</td>
                        <td className="px-4 py-2.5">{r.fullName || '—'}</td>
                        <td className="px-4 py-2.5">{r.email || '—'}</td>
                        <td className="px-4 py-2.5">{r.department || '—'}</td>
                        <td className="px-4 py-2.5 font-semibold">{r.resolvedRole || r.assignedRoleRaw || '—'}</td>
                        <td className="px-4 py-2.5">
                          {r.status === 'VALID' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                              <CheckCircle2 className="w-3.5 h-3.5" /> VALID
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              <span className={`inline-flex items-center gap-1 font-bold ${r.status === 'DUPLICATE' ? 'text-amber-700' : 'text-rose-700'}`}>
                                {r.status === 'DUPLICATE' ? <AlertTriangle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                                {r.status}
                              </span>
                              <p className="text-[11px] text-slate-500">{r.errors.join('; ')}</p>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Employee Directory */}
      {activeTab === 'employees' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadEmployees()}
                placeholder="Search by Employee ID, Name, Email, Department..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <button
              type="button"
              onClick={loadEmployees}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              Search
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Emp ID</th>
                  <th className="px-4 py-2.5">Name & Email</th>
                  <th className="px-4 py-2.5">Department</th>
                  <th className="px-4 py-2.5">Onboarding</th>
                  <th className="px-4 py-2.5">Assigned Role</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingEmployees ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">Loading employees...</td></tr>
                ) : employees.map((u) => (
                  <tr key={u._id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{u.employeeId || '—'}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-bold text-slate-800">{u.name}</p>
                      <p className="text-[11px] text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-2.5">{u.departmentId?.name || u.department || '—'}</td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <span className={`px-2 py-0.5 rounded font-bold ${u.emailVerified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                        {u.emailVerified ? 'Verified' : 'Pending OTP'}
                      </span>
                      {u.mustChangePassword && (
                        <span className="ml-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">Temp Pwd</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={u.roles?.[0] || UserRole.FACULTY}
                        onChange={(e) => handleRoleChange(u._id, e.target.value)}
                        className="px-2 py-1 rounded-lg border border-slate-200 text-xs font-semibold bg-white"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(u._id, u.isActive)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                          u.isActive ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                        }`}
                      >
                        {u.isActive ? 'Active' : 'Deactivated'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: SMTP Configuration */}
      {activeTab === 'smtp' && (
        <form onSubmit={handleSaveSmtp} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 max-w-2xl">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Free SMTP Email Configuration (Gmail / University SMTP)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              For Gmail, use <code>smtp.gmail.com</code>, port <code>587</code> (STARTTLS), and a Google App Password. Enable Test Mode for local development without sending real emails.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">SMTP Host</label>
              <input
                type="text"
                value={smtp.host}
                onChange={(e) => setSmtp({ ...smtp, host: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">SMTP Port</label>
              <input
                type="number"
                value={smtp.port}
                onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">SMTP User (Email)</label>
              <input
                type="email"
                value={smtp.user}
                onChange={(e) => setSmtp({ ...smtp, user: e.target.value })}
                placeholder="your_email@gmail.com"
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                SMTP App Password {smtp.hasPassword && <span className="text-emerald-600">(Set)</span>}
              </label>
              <input
                type="password"
                value={smtp.password}
                onChange={(e) => setSmtp({ ...smtp, password: e.target.value })}
                placeholder="Leave blank to keep existing"
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">From Email Address</label>
              <input
                type="email"
                value={smtp.from}
                onChange={(e) => setSmtp({ ...smtp, from: e.target.value })}
                placeholder="noreply@ctuniversity.in"
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={smtp.testMode}
              onChange={(e) => setSmtp({ ...smtp, testMode: e.target.checked })}
              className="rounded border-slate-300"
            />
            Local Email Testing Mode (logs emails without external SMTP connection)
          </label>

          <button
            type="submit"
            disabled={savingSmtp}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-50"
          >
            {savingSmtp ? 'Saving...' : 'Save SMTP Configuration'}
          </button>
        </form>
      )}

      {/* Tab 4: Email Logs */}
      {activeTab === 'logs' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Email Delivery & Verification Logs</h2>
            <button
              type="button"
              onClick={loadEmailLogs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-bold text-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Recipient</th>
                  <th className="px-4 py-2.5">Subject</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingLogs ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">Loading logs...</td></tr>
                ) : emailLogs.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No email logs recorded yet.</td></tr>
                ) : emailLogs.map((l) => (
                  <tr key={l._id}>
                    <td className="px-4 py-2.5 font-semibold">{l.recipientEmail}</td>
                    <td className="px-4 py-2.5">{l.subject}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{l.emailType}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        l.status === 'SENT' ? 'bg-emerald-100 text-emerald-800'
                        : l.status === 'TEST_MODE' ? 'bg-blue-100 text-blue-800'
                        : 'bg-rose-100 text-rose-800'
                      }`}>
                        {l.status}
                      </span>
                      {l.lastError && <p className="text-[10px] text-rose-600 mt-0.5">{l.lastError}</p>}
                    </td>
                    <td className="px-4 py-2.5">
                      {l.status === 'FAILED' && (
                        <button
                          type="button"
                          onClick={() => handleRetryEmail(l._id)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-bold hover:bg-indigo-100"
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
