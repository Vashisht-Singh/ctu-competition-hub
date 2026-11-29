import mongoose, { Schema, Document } from 'mongoose';
import { ApprovalLevel, CompetitionStatus } from '../types/enums.js';

export interface ICompetitionProposal extends Document {
  proposalNumber: string;
  competitionId: mongoose.Types.ObjectId;
  creatorId: mongoose.Types.ObjectId;
  creatorRole: string;
  schoolId?: mongoose.Types.ObjectId;
  departmentId?: mongoose.Types.ObjectId;
  departmentName?: string;
  currentApprovalLevel: ApprovalLevel;
  returnedFromLevel?: ApprovalLevel | null;
  status: CompetitionStatus;
  submittedAt?: Date;
  culturalApprovedAt?: Date;
  hodApprovedAt?: Date;
  adminOfficeApprovedAt?: Date;
  hosApprovedAt?: Date;
  dswApprovedAt?: Date;
  vcApprovedAt?: Date;
  publishedAt?: Date;
  culturalApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  hodApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  hosApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  administrativeApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  dswApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  vcApprovalStatus: 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED' | 'SKIPPED';
  currentApprovalStage: string;
  finalStatus: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const CompetitionProposalSchema = new Schema<ICompetitionProposal>(
  {
    proposalNumber: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    competitionId: { type: Schema.Types.ObjectId, ref: 'Competition', required: true, unique: true, index: true },
    creatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    creatorRole: { type: String, required: true },
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    departmentName: { type: String, trim: true },
    currentApprovalLevel: {
      type: String,
      enum: Object.values(ApprovalLevel),
      default: ApprovalLevel.NONE,
      index: true,
    },
    returnedFromLevel: {
      type: String,
      enum: [...Object.values(ApprovalLevel), null],
      default: null,
    },
    status: {
      type: String,
      enum: Object.values(CompetitionStatus),
      default: CompetitionStatus.DRAFT,
      index: true,
    },
    submittedAt: { type: Date },
    culturalApprovedAt: { type: Date },
    hodApprovedAt: { type: Date },
    adminOfficeApprovedAt: { type: Date },
    hosApprovedAt: { type: Date },
    dswApprovedAt: { type: Date },
    vcApprovedAt: { type: Date },
    publishedAt: { type: Date },
    culturalApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    hodApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    hosApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    administrativeApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    dswApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    vcApprovalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'RETURNED', 'REJECTED', 'SKIPPED'],
      default: 'PENDING',
    },
    currentApprovalStage: { type: String, default: 'DRAFT' },
    finalStatus: { type: String, default: 'PENDING' },
    version: { type: Number, default: 1 },
  },
  { timestamps: true }
);

export const CompetitionProposal = mongoose.model<ICompetitionProposal>(
  'CompetitionProposal',
  CompetitionProposalSchema
);
