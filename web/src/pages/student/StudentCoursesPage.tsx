import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, BookOpen, KeyRound, Lock, RotateCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { listCourses, listMyEnrollments, listMyServerAttempts, selfEnrolInCourse } from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import type { Course } from '@shared/types';

export function StudentCoursesPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [codeTarget, setCodeTarget] = useState<Course | null>(null);
  const [enrolCode, setEnrolCode] = useState('');

  const coursesQuery = useQuery({
    queryKey: ['student-courses'],
    queryFn: () => listCourses(true),
  });

  const enrollmentsQuery = useQuery({
    queryKey: ['my-enrollments', profile?.uid],
    queryFn: () => listMyEnrollments(profile!.uid),
    enabled: Boolean(profile?.uid),
  });

  const attemptsQuery = useQuery({
    queryKey: ['student-attempts-all', profile?.uid],
    queryFn: () => listMyServerAttempts(),
    enabled: Boolean(profile?.uid),
  });

  const enrolMutation = useMutation({
    mutationFn: async (vars: { courseId: string; code?: string }) => {
      if (!profile) throw new Error('Not authenticated');
      await selfEnrolInCourse(vars.courseId, profile.uid, vars.code);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['my-enrollments', profile?.uid] });
      pushToast('Enrolment confirmed.', 'success');
      setCodeTarget(null);
      setEnrolCode('');
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Enrolment failed.';
      if (msg.toLowerCase().includes('permission')) {
        pushToast('Enrolment denied. Please check your enrolment code.', 'error');
      } else {
        pushToast(msg, 'error');
      }
    },
  });

  const courses = coursesQuery.data ?? [];
  const isStaff =
    profile?.role === 'superadmin' || profile?.role === 'admin' || profile?.role === 'reviewer';
  const activeEnrolledIds = useMemo(() => {
    const set = new Set<string>();
    for (const e of enrollmentsQuery.data ?? []) {
      if (e.status === 'active') set.add(e.courseId);
    }
    return set;
  }, [enrollmentsQuery.data]);

  const enrolledCourses = useMemo(
    () => courses.filter((c) => activeEnrolledIds.has(c.id)),
    [courses, activeEnrolledIds]
  );

  const availableCourses = useMemo(
    () => courses.filter((c) => !activeEnrolledIds.has(c.id)),
    [courses, activeEnrolledIds]
  );

  const isLoading = coursesQuery.isLoading || enrollmentsQuery.isLoading;

  return (
    <div className="space-y-8">
      <SectionHeader
        kicker="Scholar Portal"
        title="Courses & Specimens"
        description="Access your enrolled courses or join open/code-protected academic programmes."
      />

      {(attemptsQuery.data ?? []).length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-medium text-[var(--ink)]">Recent Assessments</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(attemptsQuery.data ?? []).slice(0, 4).map((att) => (
              <Card key={att.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="small-caps-label text-[var(--gold-ink)]">
                    Attempt #{att.attemptNumber} ·{' '}
                    {att.status === 'in_progress' ? 'In Progress' : 'Completed'}
                  </p>
                  <p className="text-sm font-medium text-[var(--ink)] truncate">{att.assessmentTitle}</p>
                  {att.resultSummary && (
                    <p className="text-xs font-mono-num text-[var(--ink-muted)]">
                      Score: {att.resultSummary.score} / {att.resultSummary.maxScore} (
                      {att.resultSummary.percentage}%)
                    </p>
                  )}
                </div>
                {att.status === 'in_progress' ? (
                  <Link to={`/student/exams/${encodeURIComponent(att.id)}`}>
                    <Button size="sm" className="w-full sm:w-auto min-h-[40px]">
                      <RotateCw className="w-3.5 h-3.5" />
                      Resume
                    </Button>
                  </Link>
                ) : (
                  <Link to={`/student/results/${encodeURIComponent(att.id)}`}>
                    <Button size="sm" variant="secondary" className="w-full sm:w-auto min-h-[40px]">
                      Results
                    </Button>
                  </Link>
                )}
              </Card>
            ))}
          </div>
        </section>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((n) => (
            <Card key={n} className="p-6 h-40 animate-pulse bg-[var(--bg-subtle)]" />
          ))}
        </div>
      ) : courses.length === 0 ? (
        <EmptyState
          title="No active courses published"
          description="Your faculty has not activated any courses yet. Check back once your instructor publishes a course."
        />
      ) : (
        <>
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl text-[var(--ink)]">Enrolled Courses</h2>
              <span className="small-caps-label">{enrolledCourses.length} active</span>
            </div>

            {enrolledCourses.length === 0 ? (
              <Card className="p-6 text-sm text-[var(--ink-muted)]">
                You are not yet enrolled in any course. Choose an open or code-enabled course below, or ask your
                instructor to enrol you.
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {enrolledCourses.map((course) => (
                  <Card key={course.id} interactive className="p-6 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="small-caps-label text-[var(--gold-ink)]">
                          {course.code || 'Course'}
                        </span>
                        <span className="text-xs font-medium text-[var(--forest)]">Enrolled</span>
                      </div>
                      <h3 className="text-xl text-[var(--ink)]">{course.name}</h3>
                      {course.description && (
                        <p className="text-sm text-[var(--ink-muted)] line-clamp-2">{course.description}</p>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between">
                      <span className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                        Published bank
                      </span>
                      <Link
                        to={`/student/courses/${course.id}`}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline"
                      >
                        Open course
                        <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
                      </Link>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {availableCourses.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl text-[var(--ink)]">Available Catalogue</h2>
                <span className="small-caps-label">{availableCourses.length} listed</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {availableCourses.map((course) => (
                  <Card key={course.id} className="p-6 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="small-caps-label">{course.code || 'Course'}</span>
                        <span className="text-xs text-[var(--ink-muted)] capitalize">
                          {course.enrolmentMode === 'invite'
                            ? 'Invite only'
                            : course.enrolmentMode === 'code'
                            ? 'Code required'
                            : 'Open enrolment'}
                        </span>
                      </div>
                      <h3 className="text-xl text-[var(--ink)]">{course.name}</h3>
                      {course.description && (
                        <p className="text-sm text-[var(--ink-muted)] line-clamp-2">{course.description}</p>
                      )}
                    </div>

                    <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2">
                      {course.enrolmentMode === 'open' ? (
                        <Button
                          size="sm"
                          loading={enrolMutation.isPending}
                          onClick={() => enrolMutation.mutate({ courseId: course.id })}
                        >
                          Enrol in course
                        </Button>
                      ) : course.enrolmentMode === 'code' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setCodeTarget(course);
                            setEnrolCode('');
                          }}
                        >
                          <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Enter enrolment code
                        </Button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
                          <Lock className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Enrolment by faculty invitation
                        </span>
                      )}
                      {isStaff && (
                        <Link
                          to={`/student/courses/${course.id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--navy)] dark:text-[var(--gold)] hover:underline ml-auto"
                        >
                          Open as staff
                          <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </Link>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <Modal
        open={Boolean(codeTarget)}
        onClose={() => setCodeTarget(null)}
        title={`Enrol in ${codeTarget?.name ?? ''}`}
        description="Enter the course enrolment code provided by your instructor."
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!codeTarget || !enrolCode.trim()) return;
            enrolMutation.mutate({ courseId: codeTarget.id, code: enrolCode.trim() });
          }}
          className="space-y-4"
        >
          <Input
            label="Enrolment code"
            value={enrolCode}
            onChange={(e) => setEnrolCode(e.target.value)}
            placeholder="e.g. ANAT2026"
            required
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCodeTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={enrolMutation.isPending}>
              Confirm enrolment
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
