import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useNotification } from '../context/NotificationContext';
import { Competition, CompetitionStatus, ApprovalLevel } from '../types';
import { StatCard } from './StatCard';
import { Badge } from './Badge';
import { Modal } from './Modal';
import { RegistrationMonitoringPanel } from './RegistrationMonitoringPanel';
import {
  CheckSquare,
  PlusCircle,
  Clock,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Eye,
  Send,
  BarChart3,
  Building2,
} from 'lucide-react';

interface LevelApprovalDashboardProps {
  level: 'CULTURAL' | 'HOD' | 'HOS' | 'ADMIN_OFFICE' | 'VC';
}

export const LevelApprovalDashboard: React.FC<LevelApprovalDashboardProps> = ({ level }) => {
  const { user } = useAuth();
  const { showToast } = useNotification();

  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<
    'pending' | 'approvedByMe' | 'rejectedByMe' | 'returnedByMe' | 'pendingOthers' | 'all' | 'monitoring'
  >('pending');

  const [selectedComp, setSelectedComp] = useState<Competition | null>(null);
  const [reviewAction, setReviewAction] = useState<'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT'>('APPROVE');
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isCultural = level === 'CULTURAL';
  const isHod = level === 'HOD';
  const isAdminOffice = level === 'ADMIN_OFFICE';
  const isVc = level === 'VC';
  const nextLevel = isCultural
    ? 'HOD'
    : isHod
    ? 'HOS'
    : isAdminOffice
    ? 'DSW'
    : isVc
    ? 'Final Approved'
    : 'Administrative Office';
  const scopeTitle = isCultural
    ? `Cultural Coordinator Dashboard — ${user?.school?.name || 'School'}`
    : isHod
    ? `HOD Dashboard — ${user?.department || 'Department'}`
    : isAdminOffice
    ? 'Administrative Office Dashboard'
    : isVc
    ? 'Vice Chancellor Dashboard (Super Admin)'
    : `HOS Dashboard — ${user?.school?.name || 'School'}`;

  useEffect(() => {
    loadData();
  }, [user, level]);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await api.getCompetitions();
      if (res.success && res.data) {
        setCompetitions(res.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const pendingQueue = competitions.filter((c) => {
    const isCreator = c.organizer?._id === user?._id || c.organizer === user?._id;
    if (!isVc && isCreator) return false;
    if (isCultural) {
      return (
        c.currentApprovalLevel === ApprovalLevel.CULTURAL ||
        c.status === CompetitionStatus.PENDING_CULTURAL_APPROVAL
      );
    }
    if (isHod) {
      return (
        c.currentApprovalLevel === ApprovalLevel.HOD ||
        c.status === CompetitionStatus.PENDING_HOD_APPROVAL ||
        c.status === CompetitionStatus.SUBMITTED_TO_HOD
      );
    }
    if (isAdminOffice) {
      return (
        c.currentApprovalLevel === ApprovalLevel.ADMIN_OFFICE ||
        c.status === CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL
      );
    }
    if (isVc) {
      return (
        c.currentApprovalLevel === ApprovalLevel.VC ||
        c.status === CompetitionStatus.PENDING_VC_APPROVAL
      );
    }
    return (
      c.currentApprovalLevel === ApprovalLevel.HOS ||
      c.status === CompetitionStatus.PENDING_HOS_APPROVAL
    );
  });

  const forwardedCount = competitions.filter((c) => {
    if (isHod) {
      return (
        Boolean(c.hodApproval?.approvedAt) ||
        [
          CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL,
          CompetitionStatus.PENDING_DSW_APPROVAL,
          CompetitionStatus.PENDING_VC_APPROVAL,
          CompetitionStatus.FINAL_APPROVED,
          CompetitionStatus.PUBLISHED,
          CompetitionStatus.REGISTRATION_OPEN,
        ].includes(c.status)
      );
    }
    if (isAdminOffice) {
      return (
        Boolean((c as any).adminOfficeApproval?.approvedAt) ||
        [
          CompetitionStatus.PENDING_DSW_APPROVAL,
          CompetitionStatus.PENDING_VC_APPROVAL,
          CompetitionStatus.FINAL_APPROVED,
        ].includes(c.status)
      );
    }
    if (isVc) {
      return (
        Boolean((c as any).vcApproval?.approvedAt) ||
        [CompetitionStatus.FINAL_APPROVED, CompetitionStatus.PUBLISHED, CompetitionStatus.REGISTRATION_OPEN].includes(c.status)
      );
    }
    return Boolean(c.hosApproval?.approvedAt);
  }).length;

  const publishedCount = competitions.filter((c) => c.isPublished).length;

  const openReviewModal = (comp: Competition, action: 'APPROVE' | 'CHANGES_REQUESTED' | 'REJECT') => {
    setSelectedComp(comp);
    setReviewAction(action);
    setReviewRemarks(
      action === 'APPROVE'
        ? `Endorsed by ${level} (${user?.name}) and forwarded to ${nextLevel}.`
        : ''
    );
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComp) return;
    setSubmitting(true);
    try {
      const payload = { action: reviewAction, remarks: reviewRemarks };
      const res = isCultural
        ? await api.culturalReviewCompetition(selectedComp._id, payload)
        : isHod
        ? await api.hodReviewCompetition(selectedComp._id, payload)
        : isAdminOffice
        ? await api.adminOfficeReviewCompetition(selectedComp._id, payload)
        : isVc
        ? await api.vcReviewCompetition(selectedComp._id, payload)
        : await api.hosReviewCompetition(selectedComp._id, payload);

      if (res.success) {
        showToast(res.message || 'Review decision recorded!', 'success');
        setSelectedComp(null);
        loadData();
      } else {
        showToast(res.message || 'Review failed', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Review failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublish = async (comp: Competition) => {
    try {
      const res = await api.publishCompetition(comp._id);
      if (res.success) {
        showToast('Competition published and opened for student registration!', 'success');
        loadData();
      } else {
        showToast(res.message || 'Publishing failed', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Publishing failed', 'error');
    }
  };

  const approvedByMeQueue = competitions.filter((c) => {
    const chainMatch = c.approvalChain?.some(
      (s) => s.level === level && s.status === 'APPROVED' && (s.decisionBy === user?._id || !s.decisionBy)
    );
    const auditMatch = c.approvalAuditTrail?.some(
      (a) => a.action === `${level}_APPROVE` && (a.user?._id === user?._id || a.user === user?._id || a.role === level)
    );
    return Boolean(chainMatch || auditMatch);
  });

  const rejectedByMeQueue = competitions.filter((c) => {
    const chainMatch = c.approvalChain?.some((s) => s.level === level && s.status === 'REJECTED');
    const auditMatch = c.approvalAuditTrail?.some((a) => a.action === `${level}_REJECT`);
    return Boolean(chainMatch || auditMatch);
  });

  const returnedByMeQueue = competitions.filter((c) => {
    const chainMatch = c.approvalChain?.some((s) => s.level === level && s.status === 'REVISION_REQUESTED');
    const auditMatch = c.approvalAuditTrail?.some((a) => a.action === `${level}_CHANGES_REQUESTED`);
    return Boolean(chainMatch || auditMatch);
  });

  const pendingOthersQueue = competitions.filter(
    (c) =>
      c.currentApprovalLevel &&
      c.currentApprovalLevel !== ApprovalLevel.NONE &&
      c.currentApprovalLevel !== level
  );

  const listToDisplay =
    activeTab === 'pending'
      ? pendingQueue
      : activeTab === 'approvedByMe'
      ? approvedByMeQueue
      : activeTab === 'rejectedByMe'
      ? rejectedByMeQueue
      : activeTab === 'returnedByMe'
      ? returnedByMeQueue
      : activeTab === 'pendingOthers'
      ? pendingOthersQueue
      : competitions;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">{scopeTitle}</h1>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-100 text-indigo-800">
              {level} Authority
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isCultural
              ? 'Stage 2: Review Faculty proposals for cultural & student alignment before forwarding to HOD.'
              : isHod
              ? `Stage 3: Review proposals from ${user?.department || 'your department'}, approve & forward to HOS.`
              : isAdminOffice
              ? 'Stage 5: Verify administrative compliance, supporting documents, and budget details before forwarding to DSW.'
              : isVc
              ? 'Stage 7: Final university approval authority for proposals endorsed by Cultural Coordinator, HOD, HOS, Admin Office, and DSW.'
              : `Stage 4: Review HOD-endorsed proposals across ${user?.school?.name || 'your school'} and forward to Administrative Office.`}
          </p>
        </div>

        <Link
          to="/competitions/create"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md shadow-blue-500/20"
        >
          <PlusCircle className="w-4 h-4" />
          <span>{`Propose (Routes to ${nextLevel})`}</span>
        </Link>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title={`Pending ${level} Approval`}
          value={pendingQueue.length}
          subtitle="Requires your review"
          icon={Clock}
          color="amber"
        />
        <StatCard
          title={isHod ? 'Department Proposals' : isAdminOffice || isVc ? 'University Proposals' : 'School Proposals'}
          value={competitions.length}
          subtitle="Total in scope"
          icon={Building2}
          color="blue"
        />
        <StatCard
          title={`Forwarded to ${nextLevel}`}
          value={forwardedCount}
          subtitle={`${level} approved`}
          icon={Send}
          color="indigo"
        />
        <StatCard
          title="Live Published Events"
          value={publishedCount}
          subtitle="DSW approved & active"
          icon={CheckCircle2}
          color="emerald"
        />
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'pending', label: `Awaiting My Approval (${pendingQueue.length})`, activeCls: 'bg-amber-600 text-white shadow-sm' },
          { id: 'approvedByMe', label: `Approved by Me (${approvedByMeQueue.length})`, activeCls: 'bg-emerald-600 text-white shadow-sm' },
          { id: 'rejectedByMe', label: `Rejected (${rejectedByMeQueue.length})`, activeCls: 'bg-rose-600 text-white shadow-sm' },
          { id: 'returnedByMe', label: `Returned (${returnedByMeQueue.length})`, activeCls: 'bg-blue-600 text-white shadow-sm' },
          { id: 'pendingOthers', label: `Pending at Others (${pendingOthersQueue.length})`, activeCls: 'bg-indigo-600 text-white shadow-sm' },
          { id: 'all', label: `All History (${competitions.length})`, activeCls: 'bg-slate-900 text-white shadow-sm' },
          { id: 'monitoring', label: 'Registration Monitoring', activeCls: 'bg-teal-600 text-white shadow-sm' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === tab.id ? tab.activeCls : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'monitoring' ? (
        <RegistrationMonitoringPanel
          title={isHod ? 'Department Registration Monitoring' : 'School-Level Registration Monitoring'}
        />
      ) : (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-400">Loading proposals...</div>
          ) : listToDisplay.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-400">
              <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto mb-2" />
              <p className="font-bold text-slate-700">
                {activeTab === 'pending' ? `No proposals pending ${level} approval` : 'No proposals found yet'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {listToDisplay.map((comp) => {
                const isCreator = comp.organizer?._id === user?._id || comp.organizer === user?._id;
                const canReviewThis =
                  (isVc || !isCreator) &&
                  (isCultural
                    ? comp.currentApprovalLevel === ApprovalLevel.CULTURAL ||
                      comp.status === CompetitionStatus.PENDING_CULTURAL_APPROVAL
                    : isHod
                    ? comp.currentApprovalLevel === ApprovalLevel.HOD ||
                      comp.status === CompetitionStatus.PENDING_HOD_APPROVAL ||
                      comp.status === CompetitionStatus.SUBMITTED_TO_HOD
                    : isAdminOffice
                    ? comp.currentApprovalLevel === ApprovalLevel.ADMIN_OFFICE ||
                      comp.status === CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL
                    : isVc
                    ? comp.currentApprovalLevel === ApprovalLevel.VC ||
                      comp.status === CompetitionStatus.PENDING_VC_APPROVAL
                    : comp.currentApprovalLevel === ApprovalLevel.HOS ||
                      comp.status === CompetitionStatus.PENDING_HOS_APPROVAL);

                return (
                  <div
                    key={comp._id}
                    className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {comp.code}
                        </span>
                        <span className="text-sm font-bold text-slate-900">{comp.title}</span>
                        <Badge status={comp.status} size="sm" />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>
                          Proposer: <strong className="text-slate-700">{comp.organizer?.name || 'Faculty'}</strong>
                        </span>
                        <span>•</span>
                        <span>Dept: {comp.organizingDepartmentName || comp.organizingDepartment?.name || 'School-wide'}</span>
                        <span>•</span>
                        <span>Date: {new Date(comp.proposedDate).toLocaleDateString()}</span>
                        <span>•</span>
                        <span>Venue: {comp.venue}</span>
                      </div>
                      {comp.revisionNotes && comp.status === CompetitionStatus.CHANGES_REQUESTED && (
                        <p className="text-xs text-orange-700 bg-orange-50 px-2.5 py-1 rounded-lg border border-orange-200 inline-block">
                          Changes Requested: "{comp.revisionNotes}"
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                      <Link
                        to={`/competitions/${comp._id}`}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Inspect</span>
                      </Link>

                      {isCreator &&
                        [
                          CompetitionStatus.DRAFT,
                          CompetitionStatus.CHANGES_REQUESTED,
                          CompetitionStatus.REVISION_REQUIRED,
                          CompetitionStatus.RETURNED_BY_CULTURAL,
                          CompetitionStatus.RETURNED_BY_HOD,
                          CompetitionStatus.RETURNED_BY_HOS,
                          CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
                          CompetitionStatus.RETURNED_BY_DSW,
                          CompetitionStatus.RETURNED_BY_VC,
                        ].includes(comp.status) && (
                          <Link
                            to={`/competitions/create?edit=${comp._id}`}
                            className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                          >
                            Edit & Resubmit
                          </Link>
                        )}

                      {isVc && comp.status === CompetitionStatus.FINAL_APPROVED && !comp.isPublished && (
                        <button
                          onClick={() => handlePublish(comp)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Publish to Students</span>
                        </button>
                      )}

                      {canReviewThis && (
                        <>
                          <button
                            onClick={() => openReviewModal(comp, 'APPROVE')}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve → {nextLevel}</span>
                          </button>
                          <button
                            onClick={() => openReviewModal(comp, 'CHANGES_REQUESTED')}
                            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Request Changes</span>
                          </button>
                          <button
                            onClick={() => openReviewModal(comp, 'REJECT')}
                            className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Review Decision Modal */}
      {selectedComp && (
        <Modal
          isOpen={Boolean(selectedComp)}
          onClose={() => setSelectedComp(null)}
          title={`${level} Decision: ${selectedComp.title}`}
          subtitle={`Proposer: ${selectedComp.organizer?.name} • Code: ${selectedComp.code}`}
          maxWidth="lg"
        >
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setReviewAction('APPROVE')}
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                  reviewAction === 'APPROVE'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-600'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Approve → {nextLevel}</span>
              </button>
              <button
                type="button"
                onClick={() => setReviewAction('CHANGES_REQUESTED')}
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                  reviewAction === 'CHANGES_REQUESTED'
                    ? 'border-amber-600 bg-amber-50 text-amber-900 ring-1 ring-amber-600'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                <span>Request Changes</span>
              </button>
              <button
                type="button"
                onClick={() => setReviewAction('REJECT')}
                className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                  reviewAction === 'REJECT'
                    ? 'border-rose-600 bg-rose-50 text-rose-900 ring-1 ring-rose-600'
                    : 'border-slate-200 text-slate-600'
                }`}
              >
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
                <span>Reject</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Review Comments / Justification *
              </label>
              <textarea
                required
                rows={4}
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(e.target.value)}
                placeholder="Enter review notes, modification instructions, or rejection justification..."
                className="w-full p-3 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedComp(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                {submitting ? 'Submitting...' : `Confirm ${level} Decision`}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
