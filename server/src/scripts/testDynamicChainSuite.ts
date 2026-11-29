import assert from 'assert';
import http from 'http';
import { app, ensureConnected } from '../app.js';
import { disconnectDB } from '../config/db.js';
import { Competition } from '../models/Competition.js';
import { ApprovalHistory } from '../models/ApprovalHistory.js';
import { ApprovalLevel, CompetitionStatus } from '../types/enums.js';

let baseUrl = '';
let server: http.Server;

async function apiReq(path: string, options: { method?: string; token?: string; body?: any } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runTests() {
  process.env.NODE_ENV = 'test';
  process.env.SMTP_TEST_MODE = 'true';
  await ensureConnected();

  server = app.listen(0);
  const addr: any = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}/api`;

  let passed = 0;
  let failed = 0;
  const createdCompIds: string[] = [];

  const test = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name} -> ${err.message}`);
      failed++;
    }
  };

  console.log('\n🧪 Running Dynamic 7-Tier Hierarchical Approval Workflow Suite...\n');

  const loginAs = async (email: string) => {
    const r = await apiReq('/auth/login', { method: 'POST', body: { identifier: email, password: 'ctu@12345' } });
    assert.strictEqual(r.status, 200, `Login failed for ${email}`);
    return r.data.data;
  };

  const facultyAuth = await loginAs('navneet.cse@ctuniversity.in');
  const culturalAuth = await loginAs('cultural.soet@ctuniversity.in');
  const hodAuth = await loginAs('hod.cse@ctuniversity.in');
  const hosAuth = await loginAs('soet.coordinator@ctuniversity.in');
  const adminOfficeAuth = await loginAs('admin.office@ctuniversity.in');
  const dswAuth = await loginAs('dsw@ctuniversity.in');
  const vcAuth = await loginAs('vc@ctuniversity.in');

  const futureDate = new Date(Date.now() + 20 * 86400000).toISOString();
  const suffix = Date.now().toString().slice(-5);

  const createProposal = async (token: string, tag: string) => {
    const r = await apiReq('/competitions', {
      method: 'POST',
      token,
      body: {
        title: `Dynamic Chain Test ${tag} ${suffix}`,
        code: `DYN-${tag}-${suffix}`,
        description: 'Testing dynamic approval chain snapshot',
        category: 'TECHNICAL',
        scope: 'UNIVERSITY_LEVEL',
        proposedDate: futureDate,
        venue: 'CTU Auditorium',
        participationType: 'INDIVIDUAL',
        maxRegistrations: 50,
        submitForReview: true,
        submissionRemarks: `Initial submission by ${tag}`,
      },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    createdCompIds.push(r.data.data._id);
    return r.data.data;
  };

  try {
    // 1. Faculty Scenario: CULTURAL -> HOD -> HOS -> ADMIN_OFFICE -> DSW -> VC (6 stages)
    await test('S1: Faculty proposal generates 6-stage chain [CULTURAL, HOD, HOS, ADMIN_OFFICE, DSW, VC]', async () => {
      const comp = await createProposal(facultyAuth.token, 'FAC');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_CULTURAL_APPROVAL);
      assert.strictEqual(comp.currentApprovalLevel, ApprovalLevel.CULTURAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['CULTURAL', 'HOD', 'HOS', 'ADMIN_OFFICE', 'DSW', 'VC']
      );

      // Concurrency / bypass check: HOD cannot approve before Cultural Coordinator
      const bypass = await apiReq(`/competitions/${comp._id}/hod-review`, {
        method: 'POST',
        token: hodAuth.token,
        body: { action: 'APPROVE', remarks: 'Trying to skip Cultural Coordinator' },
      });
      assert.strictEqual(bypass.status, 400);

      // Concurrent duplicate click test at Cultural Coordinator
      const [r1, r2] = await Promise.all([
        apiReq(`/competitions/${comp._id}/cultural-review`, {
          method: 'POST',
          token: culturalAuth.token,
          body: { action: 'APPROVE', remarks: 'Cultural endorsed' },
        }),
        apiReq(`/competitions/${comp._id}/cultural-review`, {
          method: 'POST',
          token: culturalAuth.token,
          body: { action: 'APPROVE', remarks: 'Duplicate concurrent click' },
        }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepStrictEqual(statuses, [200, 409], `Expected [200, 409] for concurrent clicks, got ${statuses}`);

      // Continue HOD -> HOS -> ADMIN_OFFICE -> DSW -> VC
      const hodRes = await apiReq(`/competitions/${comp._id}/hod-review`, {
        method: 'POST',
        token: hodAuth.token,
        body: { action: 'APPROVE', remarks: 'HOD approved' },
      });
      assert.strictEqual(hodRes.status, 200);
      assert.strictEqual(hodRes.data.data.status, CompetitionStatus.PENDING_HOS_APPROVAL);

      const hosRes = await apiReq(`/competitions/${comp._id}/hos-review`, {
        method: 'POST',
        token: hosAuth.token,
        body: { action: 'APPROVE', remarks: 'HOS approved' },
      });
      assert.strictEqual(hosRes.status, 200);
      assert.strictEqual(hosRes.data.data.status, CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL);

      const admRes = await apiReq(`/competitions/${comp._id}/admin-office-review`, {
        method: 'POST',
        token: adminOfficeAuth.token,
        body: { action: 'APPROVE', remarks: 'Admin Office approved' },
      });
      assert.strictEqual(admRes.status, 200);
      assert.strictEqual(admRes.data.data.status, CompetitionStatus.PENDING_DSW_APPROVAL);

      const dswRes = await apiReq(`/competitions/${comp._id}/dsw-review`, {
        method: 'POST',
        token: dswAuth.token,
        body: { action: 'APPROVE', remarks: 'DSW approved' },
      });
      assert.strictEqual(dswRes.status, 200);
      assert.strictEqual(dswRes.data.data.status, CompetitionStatus.PENDING_VC_APPROVAL);

      const vcRes = await apiReq(`/competitions/${comp._id}/vc-review`, {
        method: 'POST',
        token: vcAuth.token,
        body: { action: 'APPROVE', remarks: 'VC final approval' },
      });
      assert.strictEqual(vcRes.status, 200);
      assert.strictEqual(vcRes.data.data.isPublished, true);
      assert(
        [CompetitionStatus.REGISTRATION_OPEN, CompetitionStatus.PUBLISHED].includes(vcRes.data.data.status),
        `Expected REGISTRATION_OPEN or PUBLISHED after VC approval, got ${vcRes.data.data.status}`
      );
      assert.strictEqual(vcRes.data.data.finalDecision, 'FINAL_APPROVED');

      // Verify competition is immediately visible to students on public/student discovery endpoint
      const pubRes = await apiReq('/competitions/public');
      assert.strictEqual(pubRes.status, 200);
      assert(
        pubRes.data.data.some((c: any) => c._id === comp._id),
        'VC-approved competition must be visible on public student discovery endpoint'
      );
    });

    // 1b. Cultural Coordinator Scenario: HOD -> HOS -> ADMIN_OFFICE -> DSW -> VC (5 stages)
    await test('S1b: Cultural Coordinator proposal starts at HOD with 5-stage chain [HOD, HOS, ADMIN_OFFICE, DSW, VC]', async () => {
      const comp = await createProposal(culturalAuth.token, 'CUL');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_HOD_APPROVAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['HOD', 'HOS', 'ADMIN_OFFICE', 'DSW', 'VC']
      );
      // Cultural Coordinator cannot self-approve
      const selfApp = await apiReq(`/competitions/${comp._id}/cultural-review`, {
        method: 'POST',
        token: culturalAuth.token,
        body: { action: 'APPROVE', remarks: 'Self approve' },
      });
      assert.strictEqual(selfApp.status, 403);
    });

    // 2. HOD Scenario: HOS -> ADMIN_OFFICE -> DSW -> VC (4 stages)
    await test('S2: HOD proposal starts at HOS with 4-stage chain [HOS, ADMIN_OFFICE, DSW, VC]', async () => {
      const comp = await createProposal(hodAuth.token, 'HOD');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_HOS_APPROVAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['HOS', 'ADMIN_OFFICE', 'DSW', 'VC']
      );
      // HOD cannot self-approve
      const selfApp = await apiReq(`/competitions/${comp._id}/hod-review`, {
        method: 'POST',
        token: hodAuth.token,
        body: { action: 'APPROVE', remarks: 'Self approve' },
      });
      assert.strictEqual(selfApp.status, 403);
    });

    // 3. HOS Scenario: ADMIN_OFFICE -> DSW -> VC (3 stages)
    await test('S3: HOS proposal starts at ADMIN_OFFICE with 3-stage chain [ADMIN_OFFICE, DSW, VC]', async () => {
      const comp = await createProposal(hosAuth.token, 'HOS');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['ADMIN_OFFICE', 'DSW', 'VC']
      );
    });

    // 4. Admin Office Scenario: DSW -> VC (2 stages)
    await test('S4: Admin Office proposal starts at DSW with 2-stage chain [DSW, VC]', async () => {
      const comp = await createProposal(adminOfficeAuth.token, 'ADM');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_DSW_APPROVAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['DSW', 'VC']
      );
    });

    // 5. DSW Scenario: VC (1 stage)
    await test('S5: DSW proposal starts at VC with 1-stage chain [VC]', async () => {
      const comp = await createProposal(dswAuth.token, 'DSW');
      assert.strictEqual(comp.status, CompetitionStatus.PENDING_VC_APPROVAL);
      assert.deepStrictEqual(
        comp.approvalChain.map((s: any) => s.level),
        ['VC']
      );
    });

    // 6. VC Scenario: No further approval required -> FINAL_APPROVED immediately
    await test('S6: VC proposal requires no higher approval -> FINAL_APPROVED immediately', async () => {
      const comp = await createProposal(vcAuth.token, 'VC');
      assert.strictEqual(comp.status, CompetitionStatus.FINAL_APPROVED);
      assert.strictEqual(comp.finalDecision, 'FINAL_APPROVED');
      assert.strictEqual(comp.approvalChain.length, 0);
    });

    // 7. Revision & Restart from Stage 0 + Rejection stops chain
    await test('R1: Revision request preserves history and restarts approval chain from Stage 0; Rejection stops chain', async () => {
      const comp = await createProposal(facultyAuth.token, 'REV');
      // Cultural Coordinator approves
      await apiReq(`/competitions/${comp._id}/cultural-review`, {
        method: 'POST',
        token: culturalAuth.token,
        body: { action: 'APPROVE', remarks: 'Cultural round 1 ok' },
      });
      // HOD requests revision
      const rev = await apiReq(`/competitions/${comp._id}/hod-review`, {
        method: 'POST',
        token: hodAuth.token,
        body: { action: 'CHANGES_REQUESTED', remarks: 'Update budget justification.' },
      });
      assert.strictEqual(rev.status, 200);
      assert.strictEqual(rev.data.data.status, CompetitionStatus.RETURNED_BY_HOD);

      // Faculty edits & resubmits -> restarts at CULTURAL (Stage 0) with revisionRound = 2
      const resub = await apiReq(`/competitions/${comp._id}`, {
        method: 'PUT',
        token: facultyAuth.token,
        body: { resubmit: true, budgetProposal: 7500, resubmissionNotes: 'Budget updated.' },
      });
      assert.strictEqual(resub.status, 200);
      assert.strictEqual(resub.data.data.status, CompetitionStatus.PENDING_CULTURAL_APPROVAL);
      assert.strictEqual(resub.data.data.currentApprovalLevel, ApprovalLevel.CULTURAL);
      assert.strictEqual(resub.data.data.revisionRound, 2);

      // Cultural Coordinator rejects -> stops chain permanently
      const rej = await apiReq(`/competitions/${comp._id}/cultural-review`, {
        method: 'POST',
        token: culturalAuth.token,
        body: { action: 'REJECT', remarks: 'Insufficient justification.' },
      });
      assert.strictEqual(rej.status, 200);
      assert.strictEqual(rej.data.data.status, CompetitionStatus.REJECTED_BY_CULTURAL);
      assert.strictEqual(rej.data.data.finalDecision, 'REJECTED');

      const histCount = await ApprovalHistory.countDocuments({ competitionId: comp._id });
      assert(histCount >= 5, `Previous approval history must be preserved, got ${histCount}`);
    });
  } finally {
    if (createdCompIds.length > 0) {
      await Competition.deleteMany({ _id: { $in: createdCompIds } });
      await ApprovalHistory.deleteMany({ competitionId: { $in: createdCompIds } });
    }
    server?.close();
    await disconnectDB();
  }

  console.log(`\n📊 DYNAMIC CHAIN SUITE SUMMARY: ${passed} PASSED | ${failed} FAILED\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
