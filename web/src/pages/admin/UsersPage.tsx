import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, FileSpreadsheet, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  adminEnrolWithCohort,
  bulkEnrolStudentsByEmail,
  createCohort,
  deleteCohort,
  listAllCohorts,
  listAllEnrollments,
  listCourses,
  listUsers,
  updateCohort,
  updateUserRoleAndStatus,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import type { Cohort, Role, UserProfile, UserStatus } from '@shared/types';

type TabKey = 'users' | 'cohorts' | 'bulk';

function extractEmails(raw: string): string[] {
  const matches = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

export function UsersPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const isSuperadmin = profile?.role === 'superadmin';
  const isAdmin = isSuperadmin || profile?.role === 'admin';

  const [tab, setTab] = useState<TabKey>('users');
  const [userSearch, setUserSearch] = useState('');
  const [filterCourseId, setFilterCourseId] = useState('all');

  // Single enrolment modal
  const [enrolTarget, setEnrolTarget] = useState<UserProfile | null>(null);
  const [enrolCourseId, setEnrolCourseId] = useState('');
  const [enrolCohortId, setEnrolCohortId] = useState('');
  const [enrolStatus, setEnrolStatus] = useState<'active' | 'revoked'>('active');

  // Cohorts tab state
  const [cohortCourseId, setCohortCourseId] = useState('');
  const [newCohortName, setNewCohortName] = useState('');
  const [newCohortYear, setNewCohortYear] = useState('2026');
  const [deleteTarget, setDeleteTarget] = useState<Cohort | null>(null);

  // Bulk enrolment tab state
  const [bulkCourseId, setBulkCourseId] = useState('');
  const [bulkCohortId, setBulkCohortId] = useState('');
  const [bulkRawText, setBulkRawText] = useState('');
  const [bulkResult, setBulkResult] = useState<{
    enrolledCount: number;
    unmatchedEmails: string[];
  } | null>(null);

  const usersQuery = useQuery({ queryKey: ['users'], queryFn: () => listUsers(200) });
  const coursesQuery = useQuery({ queryKey: ['courses'], queryFn: () => listCourses(false) });
  const enrollmentsQuery = useQuery({ queryKey: ['all-enrollments'], queryFn: listAllEnrollments });
  const cohortsQuery = useQuery({ queryKey: ['cohorts'], queryFn: listAllCohorts });

  const courses = coursesQuery.data ?? [];
  const enrollments = enrollmentsQuery.data ?? [];
  const cohorts = cohortsQuery.data ?? [];
  const users = usersQuery.data ?? [];

  const effectiveCohortCourseId = cohortCourseId || courses[0]?.id || '';
  const effectiveBulkCourseId = bulkCourseId || courses[0]?.id || '';

  const cohortById = useMemo(() => new Map(cohorts.map((c) => [c.id, c])), [cohorts]);
  const courseById = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (q) {
        const hit =
          u.displayName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.regNumber ?? '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (filterCourseId !== 'all') {
        const enrolled = enrollments.some(
          (e) => e.uid === u.uid && e.courseId === filterCourseId && e.status === 'active'
        );
        if (!enrolled) return false;
      }
      return true;
    });
  }, [users, userSearch, filterCourseId, enrollments]);

  const courseCohorts = useMemo(
    () => cohorts.filter((c) => c.courseId === effectiveCohortCourseId),
    [cohorts, effectiveCohortCourseId]
  );

  const enrolModalCohorts = useMemo(
    () => cohorts.filter((c) => c.courseId === enrolCourseId && c.status === 'active'),
    [cohorts, enrolCourseId]
  );

  const bulkModalCohorts = useMemo(
    () => cohorts.filter((c) => c.courseId === effectiveBulkCourseId && c.status === 'active'),
    [cohorts, effectiveBulkCourseId]
  );

  const parsedBulkEmails = useMemo(() => extractEmails(bulkRawText), [bulkRawText]);

  const createCohortMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !effectiveCohortCourseId || !newCohortName.trim()) {
        throw new Error('Course and cohort name are required.');
      }
      return createCohort(
        {
          courseId: effectiveCohortCourseId,
          name: newCohortName,
          academicYear: newCohortYear,
        },
        profile
      );
    },
    onSuccess: async () => {
      setNewCohortName('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cohorts'] }),
        qc.invalidateQueries({ queryKey: ['admin-dashboard-summary'] }),
      ]);
      pushToast('Cohort created.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to create cohort.', 'error');
    },
  });

  const bulkEnrolMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !effectiveBulkCourseId) throw new Error('Select a course.');
      if (parsedBulkEmails.length === 0) throw new Error('Enter or upload at least one valid email address.');
      return bulkEnrolStudentsByEmail({
        courseId: effectiveBulkCourseId,
        cohortId: bulkCohortId || null,
        emails: parsedBulkEmails,
        users,
        actor: profile,
      });
    },
    onSuccess: async (res) => {
      setBulkResult(res);
      await qc.invalidateQueries({ queryKey: ['all-enrollments'] });
      pushToast(
        `Enrolled ${res.enrolledCount} scholar(s).${
          res.unmatchedEmails.length ? ` ${res.unmatchedEmails.length} email(s) not registered yet.` : ''
        }`,
        res.enrolledCount > 0 ? 'success' : 'info'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Bulk enrolment failed.', 'error');
    },
  });

  const handleCsvUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const emails = extractEmails(text);
    if (emails.length === 0) {
      pushToast('No valid email addresses found in the selected file.', 'error');
      return;
    }
    setBulkRawText((prev) => {
      const combined = Array.from(new Set([...extractEmails(prev), ...emails]));
      return combined.join('\n');
    });
    pushToast(`Loaded ${emails.length} email(s) from ${file.name}.`, 'info');
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Access Control & Rosters"
        title="Students, Cohorts & Enrolment"
        description="Assign staff roles, organize course cohorts, and manage individual or CSV bulk student enrolments."
      />

      {/* Segmented View Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-3">
        {[
          { key: 'users' as const, label: `Users & Enrolments (${users.length})`, icon: Users },
          { key: 'cohorts' as const, label: `Cohorts (${cohorts.length})`, icon: Plus },
          { key: 'bulk' as const, label: 'Bulk CSV / Email Enrolment', icon: FileSpreadsheet },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`h-10 px-4 inline-flex items-center gap-2 rounded-[6px] text-sm font-medium border transition-colors ${
                active
                  ? 'bg-[var(--navy)] text-white border-[var(--navy)]'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-muted)] border-[var(--border)] hover:text-[var(--ink)]'
              }`}
            >
              <Icon className="w-4 h-4" strokeWidth={1.5} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              placeholder="Search by name, email, or reg number…"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
            <Select
              value={filterCourseId}
              onChange={(e) => setFilterCourseId(e.target.value)}
              aria-label="Filter by enrolled course"
            >
              <option value="all">All users (any course)</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  Enrolled in: {c.name}
                </option>
              ))}
            </Select>
          </div>

          <Card className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-subtle)] text-xs text-[var(--ink-muted)]">
                  <th className="py-3 px-4 font-semibold">User</th>
                  <th className="py-3 px-4 font-semibold">Role</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold">Enrolled Courses &amp; Cohorts</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const userEnrollments = enrollments.filter(
                    (e) => e.uid === u.uid && e.status === 'active'
                  );
                  const canModify =
                    isAdmin && (isSuperadmin || u.role !== 'superadmin') && u.uid !== profile?.uid;

                  return (
                    <tr key={u.uid} className="border-b border-[var(--border)] last:border-b-0">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[var(--ink)]">{u.displayName}</div>
                        <div className="text-xs text-[var(--ink-muted)]">{u.email}</div>
                        {u.regNumber && (
                          <div className="text-[11px] font-mono-num text-[var(--ink-muted)]">
                            Reg: {u.regNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {canModify ? (
                          <Select
                            value={u.role}
                            onChange={async (e) => {
                              if (!profile) return;
                              const nextRole = e.target.value as Role;
                              await updateUserRoleAndStatus(
                                u.uid,
                                { role: nextRole, status: u.status },
                                profile
                              );
                              await qc.invalidateQueries({ queryKey: ['users'] });
                              pushToast(`Updated ${u.displayName} role to ${nextRole}.`, 'success');
                            }}
                            className="!h-9 !w-36 text-xs"
                          >
                            <option value="student">Student</option>
                            <option value="reviewer">Reviewer</option>
                            <option value="admin">Admin</option>
                            {isSuperadmin && <option value="superadmin">Superadmin</option>}
                          </Select>
                        ) : (
                          <span className="capitalize font-medium">{u.role}</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {canModify ? (
                          <Select
                            value={u.status}
                            onChange={async (e) => {
                              if (!profile) return;
                              const nextStatus = e.target.value as UserStatus;
                              await updateUserRoleAndStatus(
                                u.uid,
                                { role: u.role, status: nextStatus },
                                profile
                              );
                              await qc.invalidateQueries({ queryKey: ['users'] });
                              pushToast(`User status updated to ${nextStatus}.`, 'info');
                            }}
                            className="!h-9 !w-32 text-xs"
                          >
                            <option value="active">Active</option>
                            <option value="suspended">Suspended</option>
                          </Select>
                        ) : (
                          <span className="capitalize">{u.status}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[var(--ink-muted)]">
                        {userEnrollments.length === 0 ? (
                          'None'
                        ) : (
                          <div className="space-y-1">
                            {userEnrollments.map((en) => {
                              const crs = courseById.get(en.courseId);
                              const coh = en.cohortId ? cohortById.get(en.cohortId) : undefined;
                              return (
                                <div key={en.id}>
                                  <span className="text-[var(--ink)] font-medium">
                                    {crs?.name ?? en.courseId}
                                  </span>
                                  {coh && (
                                    <span className="text-[var(--ink-muted)]">
                                      {' '}
                                      · {coh.name}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isAdmin && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const firstCourse = courses[0]?.id ?? '';
                              const existing = enrollments.find(
                                (e) => e.uid === u.uid && e.courseId === firstCourse
                              );
                              setEnrolTarget(u);
                              setEnrolCourseId(firstCourse);
                              setEnrolCohortId(existing?.cohortId ?? '');
                              setEnrolStatus(existing?.status ?? 'active');
                            }}
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Enrol / Cohort
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === 'cohorts' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <Card className="lg:col-span-4 p-5 space-y-4">
              <div>
                <p className="small-caps-label">New Group</p>
                <h2 className="text-xl text-[var(--ink)]">Create Course Cohort</h2>
              </div>
              <Select
                label="Course"
                value={effectiveCohortCourseId}
                onChange={(e) => setCohortCourseId(e.target.value)}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code ? `${c.code} — ${c.name}` : c.name}
                  </option>
                ))}
              </Select>
              <Input
                label="Cohort Name"
                placeholder="e.g. 2026 MBChB Year 2 — Group A"
                value={newCohortName}
                onChange={(e) => setNewCohortName(e.target.value)}
              />
              <Input
                label="Academic Year"
                placeholder="e.g. 2026"
                value={newCohortYear}
                onChange={(e) => setNewCohortYear(e.target.value)}
              />
              <Button
                className="w-full"
                disabled={!isAdmin || !effectiveCohortCourseId || !newCohortName.trim()}
                loading={createCohortMutation.isPending}
                onClick={() => void createCohortMutation.mutateAsync()}
              >
                <Plus className="w-4 h-4" />
                Create Cohort
              </Button>
            </Card>

            <Card className="lg:col-span-8 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
                <div>
                  <p className="small-caps-label">Course Cohorts</p>
                  <h2 className="text-xl text-[var(--ink)]">
                    {courseById.get(effectiveCohortCourseId)?.name ?? 'Select a course'}
                  </h2>
                </div>
                <span className="text-xs text-[var(--ink-muted)] tabular-nums">
                  {courseCohorts.length} cohort(s)
                </span>
              </div>

              {courseCohorts.length === 0 ? (
                <EmptyState
                  title="No cohorts configured"
                  description="Create a cohort on the left to segment assessments by graduating year, tutorial group, or campus."
                />
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {courseCohorts.map((coh) => {
                    const memberCount = enrollments.filter(
                      (e) => e.courseId === coh.courseId && e.cohortId === coh.id && e.status === 'active'
                    ).length;
                    return (
                      <div
                        key={coh.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-medium text-[var(--ink)]">{coh.name}</p>
                          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
                            {coh.academicYear ? `${coh.academicYear} · ` : ''}
                            {memberCount} active student(s) ·{' '}
                            <span
                              className={
                                coh.status === 'active'
                                  ? 'text-[var(--forest)] font-medium'
                                  : 'text-[var(--ink-muted)]'
                              }
                            >
                              {coh.status}
                            </span>
                          </p>
                        </div>

                        {isAdmin && (
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                if (!profile) return;
                                const nextStatus = coh.status === 'active' ? 'archived' : 'active';
                                await updateCohort(coh.id, { status: nextStatus }, profile);
                                await qc.invalidateQueries({ queryKey: ['cohorts'] });
                                pushToast(`Cohort marked ${nextStatus}.`, 'info');
                              }}
                            >
                              {coh.status === 'active' ? (
                                <>
                                  <Archive className="w-3.5 h-3.5" />
                                  Archive
                                </>
                              ) : (
                                <>
                                  <ArchiveRestore className="w-3.5 h-3.5" />
                                  Restore
                                </>
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={memberCount > 0}
                              title={
                                memberCount > 0
                                  ? 'Reassign or revoke enrolled students before deleting this cohort'
                                  : 'Delete cohort'
                              }
                              onClick={() => setDeleteTarget(coh)}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {tab === 'bulk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Card className="lg:col-span-7 p-5 space-y-4">
            <div>
              <p className="small-caps-label">Roster Import</p>
              <h2 className="text-xl text-[var(--ink)]">Bulk Student Enrolment</h2>
              <p className="text-xs text-[var(--ink-muted)] mt-1">
                Paste email addresses or import a CSV roster. Registered accounts are enrolled immediately and assigned to the chosen cohort.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Select
                label="Target Course"
                value={effectiveBulkCourseId}
                onChange={(e) => {
                  setBulkCourseId(e.target.value);
                  setBulkCohortId('');
                }}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code ? `${c.code} — ${c.name}` : c.name}
                  </option>
                ))}
              </Select>

              <Select
                label="Assign Cohort (optional)"
                value={bulkCohortId}
                onChange={(e) => setBulkCohortId(e.target.value)}
              >
                <option value="">No specific cohort</option>
                {bulkModalCohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bulk-roster-upload" className="block text-sm font-medium text-[var(--ink)]">
                Upload CSV or TXT Roster (optional)
              </label>
              <input
                id="bulk-roster-upload"
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                onChange={(e) => void handleCsvUpload(e.target.files?.[0])}
                className="block w-full text-xs text-[var(--ink-muted)] file:mr-3 file:py-2 file:px-3 file:rounded-[6px] file:border file:border-[var(--border)] file:bg-[var(--bg-subtle)] file:text-xs file:font-medium file:text-[var(--ink)]"
              />
            </div>

            <Textarea
              label={`Student Emails (${parsedBulkEmails.length} detected)`}
              rows={7}
              placeholder="student1@university.edu&#10;student2@university.edu, student3@university.edu"
              value={bulkRawText}
              onChange={(e) => setBulkRawText(e.target.value)}
            />

            <div className="flex items-center justify-between gap-3">
              <Button
                variant="secondary"
                onClick={() => {
                  setBulkRawText('');
                  setBulkResult(null);
                }}
              >
                Clear
              </Button>
              <Button
                disabled={!isAdmin || !effectiveBulkCourseId || parsedBulkEmails.length === 0}
                loading={bulkEnrolMutation.isPending}
                onClick={() => void bulkEnrolMutation.mutateAsync()}
              >
                Enrol {parsedBulkEmails.length} Email(s)
              </Button>
            </div>
          </Card>

          <Card className="lg:col-span-5 p-5 space-y-4">
            <div>
              <p className="small-caps-label">Import Outcome</p>
              <h2 className="text-xl text-[var(--ink)]">Matching Summary</h2>
            </div>

            {!bulkResult ? (
              <p className="text-sm text-[var(--ink-muted)]">
                Submit a list of emails on the left to grant course access in batch. Any email without an existing Loom Academia account will be reported here.
              </p>
            ) : (
              <div className="space-y-4 text-sm">
                <div className="p-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-subtle)]">
                  <p className="font-semibold text-[var(--forest)] tabular-nums">
                    {bulkResult.enrolledCount} scholar(s) enrolled successfully
                  </p>
                </div>

                {bulkResult.unmatchedEmails.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--amber)] tabular-nums">
                      Unmatched Emails ({bulkResult.unmatchedEmails.length}) — not signed up yet
                    </p>
                    <ul className="max-h-48 overflow-y-auto divide-y divide-[var(--border)] border border-[var(--border)] rounded-[6px] text-xs">
                      {bulkResult.unmatchedEmails.map((em) => (
                        <li key={em} className="px-3 py-1.5 font-mono-num text-[var(--ink-muted)]">
                          {em}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Enrol & Cohort Modal */}
      <Modal
        open={Boolean(enrolTarget)}
        onClose={() => setEnrolTarget(null)}
        title={`Enrol ${enrolTarget?.displayName ?? ''}`}
        description="Assign course access and an optional cohort for targeted spot-test scheduling."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <Select
            label="Course"
            value={enrolCourseId}
            onChange={(e) => {
              const nextCId = e.target.value;
              setEnrolCourseId(nextCId);
              const existing = enrollments.find(
                (en) => en.uid === enrolTarget?.uid && en.courseId === nextCId
              );
              setEnrolCohortId(existing?.cohortId ?? '');
              setEnrolStatus(existing?.status ?? 'active');
            }}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>

          <Select
            label="Cohort (optional)"
            value={enrolCohortId}
            onChange={(e) => setEnrolCohortId(e.target.value)}
          >
            <option value="">No specific cohort</option>
            {enrolModalCohorts.map((coh) => (
              <option key={coh.id} value={coh.id}>
                {coh.name}
              </option>
            ))}
          </Select>

          <Select
            label="Enrolment Status"
            value={enrolStatus}
            onChange={(e) => setEnrolStatus(e.target.value as 'active' | 'revoked')}
          >
            <option value="active">Active</option>
            <option value="revoked">Revoked</option>
          </Select>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEnrolTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!enrolCourseId}
              onClick={async () => {
                if (!profile || !enrolTarget || !enrolCourseId) return;
                await adminEnrolWithCohort(
                  enrolCourseId,
                  enrolTarget.uid,
                  enrolStatus,
                  enrolCohortId || null,
                  profile
                );
                await qc.invalidateQueries({ queryKey: ['all-enrollments'] });
                setEnrolTarget(null);
                pushToast(
                  enrolStatus === 'active'
                    ? 'Course enrolment and cohort saved.'
                    : 'Course enrolment revoked.',
                  'success'
                );
              }}
            >
              Save Enrolment
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Cohort"
        description={`Permanently delete cohort "${deleteTarget?.name ?? ''}"?`}
        confirmLabel="Delete Cohort"
        danger
        onConfirm={async () => {
          if (!profile || !deleteTarget) return;
          await deleteCohort(deleteTarget.id, profile);
          setDeleteTarget(null);
          await qc.invalidateQueries({ queryKey: ['cohorts'] });
          pushToast('Cohort deleted.', 'info');
        }}
      />
    </div>
  );
}
