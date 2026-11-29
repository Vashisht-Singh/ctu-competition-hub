import React from 'react';
import { CheckCircle2, Clock, XCircle, RotateCcw, Send, Lock } from 'lucide-react';
import { Badge } from './Badge';
import { ApprovalStageSnapshot } from '../types';

interface TimelineEntry {
  _id?: string;
  approverName?: string;
  user?: { name?: string; designation?: string; roles?: string[] };
  approverRole?: string;
  role?: string;
  approvalLevel?: string;
  decision?: string;
  action?: string;
  comments?: string;
  remarks?: string;
  previousStatus?: string;
  newStatus?: string;
  timestamp: string;
}

interface ApprovalTimelineCardProps {
  title?: string;
  currentStatus: string;
  currentLevel?: string;
  creatorRole?: string;
  creatorName?: string;
  creatorDesignation?: string;
  approvalChain?: ApprovalStageSnapshot[];
  entries: TimelineEntry[];
}

export const ApprovalTimelineCard: React.FC<ApprovalTimelineCardProps> = ({
  title = 'Dynamic Proposal Approval Journey',
  currentStatus,
  currentLevel,
  creatorRole,
  creatorName,
  creatorDesignation,
  approvalChain = [],
  entries,
}) => {
  const getStageBadge = (stageStatus: string) => {
    switch (stageStatus) {
      case 'APPROVED':
        return {
          icon: CheckCircle2,
          ring: 'bg-emerald-100 text-emerald-700',
          card: 'bg-emerald-50/50 border-emerald-200',
          pill: 'bg-emerald-100 text-emerald-800',
          label: 'Approved',
        };
      case 'PENDING':
        return {
          icon: Clock,
          ring: 'bg-amber-100 text-amber-700',
          card: 'bg-amber-50/60 border-amber-300',
          pill: 'bg-amber-100 text-amber-800',
          label: 'Pending',
        };
      case 'REJECTED':
        return {
          icon: XCircle,
          ring: 'bg-rose-100 text-rose-700',
          card: 'bg-rose-50/50 border-rose-200',
          pill: 'bg-rose-100 text-rose-800',
          label: 'Rejected',
        };
      case 'REVISION_REQUESTED':
        return {
          icon: RotateCcw,
          ring: 'bg-blue-100 text-blue-700',
          card: 'bg-blue-50/60 border-blue-200',
          pill: 'bg-blue-100 text-blue-800',
          label: 'Revision Requested',
        };
      default:
        return {
          icon: Lock,
          ring: 'bg-slate-100 text-slate-400',
          card: 'bg-slate-50/60 border-slate-200/80',
          pill: 'bg-slate-100 text-slate-600',
          label: 'Locked',
        };
    }
  };

  const getAuditStyle = (actionStr: string) => {
    const upper = actionStr.toUpperCase();
    if (upper.includes('REJECT')) return { icon: XCircle, bg: 'bg-rose-100 text-rose-700' };
    if (upper.includes('CHANGE') || upper.includes('REVISION') || upper.includes('RETURN')) {
      return { icon: RotateCcw, bg: 'bg-blue-100 text-blue-700' };
    }
    if (upper.includes('APPROVE') || upper.includes('PUBLISH')) {
      return { icon: CheckCircle2, bg: 'bg-emerald-100 text-emerald-700' };
    }
    if (upper.includes('SUBMIT')) return { icon: Send, bg: 'bg-amber-100 text-amber-700' };
    return { icon: Clock, bg: 'bg-slate-100 text-slate-600' };
  };

  const chainLabels = approvalChain.length > 0
    ? [creatorDesignation || creatorRole || 'Creator', ...approvalChain.map((s) => s.level)].join(' → ')
    : creatorRole === 'VC'
    ? 'Vice Chancellor (No Higher Approval Required)'
    : 'Dynamic Sequential Chain';

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Required Approval Sequence: <span className="font-semibold text-slate-700">{chainLabels}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentLevel && currentLevel !== 'NONE' && (
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
              Responsible: {currentLevel.replace(/_/g, ' ')}
            </span>
          )}
          <Badge status={currentStatus} size="sm" />
        </div>
      </div>

      {/* Section 8: Interactive Vertical Stage Tracker */}
      {approvalChain.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Sequential Approval Stages
          </p>
          <ol className="relative border-l-2 border-slate-200 ml-3 space-y-3">
            {/* Initiator Node */}
            <li className="ml-5 relative">
              <span className="absolute -left-[29px] top-0.5 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-white bg-emerald-100 text-emerald-700">
                <Send className="w-3.5 h-3.5" />
              </span>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {creatorName || 'Initiator'} ({creatorDesignation || creatorRole || 'Creator'})
                  </p>
                  <p className="text-[11px] text-slate-500">Proposal Initiated &amp; Submitted</p>
                </div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Submitted
                </span>
              </div>
            </li>

            {approvalChain.map((stage) => {
              const st = getStageBadge(stage.status);
              const Icon = st.icon;
              return (
                <li key={`${stage.order}-${stage.level}`} className="ml-5 relative">
                  <span
                    className={`absolute -left-[29px] top-0.5 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-white ${st.ring}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <div className={`rounded-xl border p-3 space-y-1 ${st.card}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900">
                          Stage {stage.order}: {stage.label}
                        </span>
                        {stage.decisionByName ? (
                          <p className="text-[11px] text-slate-600">
                            {stage.decisionByName} ({stage.decisionByDesignation || stage.level})
                          </p>
                        ) : stage.assignedApproverName ? (
                          <p className="text-[11px] text-slate-500">
                            Assigned Authority: {stage.assignedApproverName}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        {stage.decisionAt && (
                          <span className="text-[10px] text-slate-400">
                            {new Date(stage.decisionAt).toLocaleString()}
                          </span>
                        )}
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${st.pill}`}>
                          {st.label}
                        </span>
                      </div>
                    </div>
                    {stage.comments && (
                      <p className="text-[11px] text-slate-700 bg-white/80 rounded-lg px-2.5 py-1.5 border border-slate-200/70">
                        "{stage.comments}"
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Complete Chronological Audit History */}
      <div className="space-y-2 pt-2 border-t border-slate-100">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Complete Approval Audit Log ({entries.length})
        </p>
        {entries.length === 0 ? (
          <p className="text-xs text-slate-400 py-3 text-center">No approval actions recorded yet.</p>
        ) : (
          <ol className="relative border-l-2 border-slate-200 ml-3 space-y-3">
            {entries.map((entry, idx) => {
              const label = entry.action || entry.decision || 'ACTION';
              const { icon: Icon, bg } = getAuditStyle(label);
              const actorName = entry.approverName || entry.user?.name || 'System User';
              const actorRole = entry.approverRole || entry.role || entry.approvalLevel || '';
              const note = entry.comments || entry.remarks;

              return (
                <li key={entry._id || idx} className="ml-5 relative">
                  <span
                    className={`absolute -left-[29px] top-0.5 w-6 h-6 rounded-full flex items-center justify-center ring-4 ring-white ${bg}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <div className="bg-slate-50/80 rounded-xl border border-slate-200/70 p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {label.replace(/_/g, ' ')}
                        </span>
                        {actorRole && (
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                            {actorRole}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      By <strong className="text-slate-800">{actorName}</strong>
                      {entry.newStatus && (
                        <>
                          {' '}
                          • Status:{' '}
                          <span className="font-semibold text-slate-800">
                            {entry.newStatus.replace(/_/g, ' ')}
                          </span>
                        </>
                      )}
                    </p>
                    {note && (
                      <p className="text-xs text-slate-700 bg-white rounded-lg px-2.5 py-1.5 border border-slate-200/60 mt-1">
                        "{note}"
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
};
