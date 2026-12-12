import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  fetchAttemptState,
  finishAttemptApi,
  submitAttemptAnswerApi,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { useToast } from '@/components/ui/Toast';
import type { AttemptServePayload, SubmitAnswerRequest } from '@shared/types';

interface QueuedSubmission {
  attemptId: string;
  payload: SubmitAnswerRequest;
  queuedAtMs: number;
}

function getDraftStorageKey(attemptId: string, stationIndex: number): string {
  return `loom_exam_draft_${attemptId}_${stationIndex}`;
}

function getQueueStorageKey(attemptId: string): string {
  return `loom_exam_queue_${attemptId}`;
}

function makeIdempotencyKey(attemptId: string, stationIndex: number): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `idem_${attemptId.slice(-8)}_s${stationIndex}_${Date.now()}_${rand}`;
}

function formatRemaining(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function StudentExamPage() {
  const { attemptId = '' } = useParams();
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [state, setState] = useState<AttemptServePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedSubmission, setQueuedSubmission] = useState<QueuedSubmission | null>(() => {
    try {
      const raw = localStorage.getItem(getQueueStorageKey(attemptId));
      return raw ? (JSON.parse(raw) as QueuedSubmission) : null;
    } catch {
      return null;
    }
  });

  // Authoritative monotonic clock anchor (immune to client clock manipulation!)
  const clockAnchorRef = useRef<{ serverMs: number; perfMs: number } | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const autoAdvanceFiredRef = useRef<number | null>(null);
  const activeIdemKeyRef = useRef<{ stationIndex: number; key: string } | null>(null);

  const applyServerState = useCallback(
    (nextState: AttemptServePayload) => {
      clockAnchorRef.current = {
        serverMs: nextState.serverNowMs,
        perfMs: performance.now(),
      };
      setState(nextState);

      if (nextState.status !== 'in_progress') {
        navigate(`/student/results/${encodeURIComponent(nextState.attemptId)}`, { replace: true });
        return;
      }

      if (nextState.station) {
        const idx = nextState.station.index;
        setActiveImageIdx(0);
        // Reset per-station idempotency key when moving to a new station
        if (activeIdemKeyRef.current?.stationIndex !== idx) {
          activeIdemKeyRef.current = {
            stationIndex: idx,
            key: makeIdempotencyKey(nextState.attemptId, idx),
          };
        }

        // Merge local draft if present and newer/non-empty
        const merged = { ...(nextState.station.answers ?? {}) };
        try {
          const rawDraft = localStorage.getItem(getDraftStorageKey(nextState.attemptId, idx));
          if (rawDraft) {
            const parsed = JSON.parse(rawDraft) as Record<string, string>;
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === 'string' && v.length > 0 && !merged[k]) {
                merged[k] = v;
              }
            }
          }
        } catch {
          // ignore localStorage read errors
        }
        setAnswers(merged);
      }
    },
    [navigate]
  );

  const loadInitialState = useCallback(async () => {
    if (!attemptId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchAttemptState(attemptId);
      applyServerState(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load exam attempt.');
    } finally {
      setLoading(false);
    }
  }, [attemptId, applyServerState]);

  useEffect(() => {
    void loadInitialState();
  }, [loadInitialState]);

  const flushQueuedSubmission = useCallback(async () => {
    if (!queuedSubmission) return;
    setSubmitting(true);
    try {
      const result = await submitAttemptAnswerApi(queuedSubmission.attemptId, queuedSubmission.payload);
      localStorage.removeItem(getQueueStorageKey(queuedSubmission.attemptId));
      setQueuedSubmission(null);
      if (!result.accepted && result.message) {
        pushToast(result.message, 'error');
      } else if (result.idempotentReplay) {
        pushToast('Recovered queued station submission cleanly.', 'success');
      }
      applyServerState(result.state);
    } catch {
      // Keep queued if still offline
    } finally {
      setSubmitting(false);
    }
  }, [queuedSubmission, applyServerState, pushToast]);

  // Network drop recovery listeners
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void flushQueuedSubmission();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushQueuedSubmission]);

  // Monotonic countdown tick synced to serverNowMs
  useEffect(() => {
    if (!state || state.status !== 'in_progress' || !state.station?.deadlineAtMs) {
      return;
    }

    const deadlineMs = state.station.deadlineAtMs;
    const graceDeadlineMs = state.station.graceDeadlineAtMs ?? deadlineMs;
    const stationIdx = state.station.index;

    const tick = () => {
      const anchor = clockAnchorRef.current;
      if (!anchor) return;
      const estimatedServerNow = anchor.serverMs + (performance.now() - anchor.perfMs);
      const diff = deadlineMs - estimatedServerNow;
      setRemainingMs(Math.max(0, diff));

      // Once grace period also expires, auto-poll server to transition station cleanly
      if (estimatedServerNow > graceDeadlineMs + 350 && autoAdvanceFiredRef.current !== stationIdx) {
        autoAdvanceFiredRef.current = stationIdx;
        void fetchAttemptState(state.attemptId)
          .then((next) => {
            applyServerState(next);
          })
          .catch(() => {
            // Reset guard so user/online handler can retry
            autoAdvanceFiredRef.current = null;
          });
      }
    };

    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [state, applyServerState]);

  const updatePartAnswer = (partKey: string, val: string) => {
    setAnswers((prev) => {
      const next = { ...prev, [partKey]: val };
      if (state?.station) {
        try {
          localStorage.setItem(
            getDraftStorageKey(state.attemptId, state.station.index),
            JSON.stringify(next)
          );
        } catch {
          // ignore quota errors
        }
      }
      return next;
    });
  };

  const handleSubmitStation = async () => {
    if (!state?.station || submitting) return;
    const idx = state.station.index;

    if (!activeIdemKeyRef.current || activeIdemKeyRef.current.stationIndex !== idx) {
      activeIdemKeyRef.current = {
        stationIndex: idx,
        key: makeIdempotencyKey(state.attemptId, idx),
      };
    }

    const payload: SubmitAnswerRequest = {
      stationIndex: idx,
      answers,
      action: 'submit_next',
      idempotencyKey: activeIdemKeyRef.current.key,
    };

    setSubmitting(true);
    try {
      const result = await submitAttemptAnswerApi(state.attemptId, payload);
      localStorage.removeItem(getDraftStorageKey(state.attemptId, idx));
      localStorage.removeItem(getQueueStorageKey(state.attemptId));
      setQueuedSubmission(null);

      if (!result.accepted) {
        pushToast(result.message || 'Submission arrived after server deadline.', 'error');
      }
      applyServerState(result.state);
    } catch (err) {
      // Network drop: persist submission payload with exact same idempotencyKey to flush when back online
      const item: QueuedSubmission = {
        attemptId: state.attemptId,
        payload,
        queuedAtMs: Date.now(),
      };
      try {
        localStorage.setItem(getQueueStorageKey(state.attemptId), JSON.stringify(item));
      } catch {
        // ignore quota errors
      }
      setQueuedSubmission(item);
      pushToast(
        err instanceof Error && !navigator.onLine
          ? 'Network offline — response queued safely for automatic retry.'
          : 'Connection interrupted — submission queued with idempotency receipt.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleNavigateStation = async (targetIndex: number) => {
    if (!state?.station || !state.allowBackNavigation || submitting) return;
    setSubmitting(true);
    try {
      const result = await submitAttemptAnswerApi(state.attemptId, {
        stationIndex: state.station.index,
        answers,
        action: 'navigate',
        targetIndex,
        idempotencyKey: makeIdempotencyKey(state.attemptId, state.station.index),
      });
      applyServerState(result.state);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to switch station.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinishEarly = async () => {
    if (!state || submitting) return;
    setSubmitting(true);
    try {
      if (state.station) {
        await submitAttemptAnswerApi(state.attemptId, {
          stationIndex: state.station.index,
          answers,
          action: 'save_draft',
          idempotencyKey: makeIdempotencyKey(state.attemptId, state.station.index),
        }).catch(() => undefined);
      }
      await finishAttemptApi(state.attemptId);
      navigate(`/student/results/${encodeURIComponent(state.attemptId)}`, { replace: true });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to finish exam.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const currentStation = state?.station ?? null;
  const currentImgId = currentStation?.imageIds[activeImageIdx];
  const currentImgUrls = currentImgId ? currentStation?.signedUrls[currentImgId] : undefined;
  const currentImgAnnotations = useMemo(
    () =>
      currentStation?.annotations.filter((a) => !currentImgId || a.imageId === currentImgId) ?? [],
    [currentStation, currentImgId]
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <div className="mx-auto h-7 w-7 rounded-full border-2 border-[var(--border)] border-t-[var(--gold)] animate-spin" />
          <p className="text-sm text-[var(--ink-muted)]">Connecting to exam server…</p>
        </div>
      </div>
    );
  }

  if (loadError || !state || !currentStation) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-5 space-y-4">
          <p className="small-caps-label text-[var(--crimson)]">Exam Unavailable</p>
          <p className="text-sm text-[var(--ink)]">{loadError || 'Unable to resume station.'}</p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void loadInitialState()}>
              <RefreshCw className="w-4 h-4" />
              Retry
            </Button>
            <Link to="/student/courses">
              <Button>Back to courses</Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const isLastStation = currentStation.index + 1 >= state.totalStations;
  const urgent = remainingMs <= 10_000;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-paper)] text-[var(--ink)] max-w-full overflow-x-hidden">
      {/* Compact Sticky Exam Bar (52px <= 15% of 360x640 viewport) */}
      <header className="sticky top-0 z-30 h-[52px] px-3 sm:px-6 bg-[var(--bg-surface)] border-b border-[var(--border)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            to={`/student/courses/${encodeURIComponent(state.courseId)}`}
            aria-label="Return to course"
            className="h-9 w-9 inline-flex items-center justify-center rounded-[6px] border border-[var(--border)] text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
          </Link>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--ink)] font-mono-num truncate">
              Station {currentStation.index + 1} / {state.totalStations}
            </p>
            <p className="text-[11px] text-[var(--ink-muted)] truncate">
              {state.allowBackNavigation ? 'Free navigation' : 'Forward-only'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isOnline && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--crimson)]">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </span>
          )}
          <div
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border text-sm font-semibold font-mono-num ${
              urgent
                ? 'border-[var(--crimson)] text-[var(--crimson)] bg-[var(--bg-paper)]'
                : 'border-[var(--border)] text-[var(--ink)] bg-[var(--bg-paper)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            <span>{formatRemaining(remainingMs)}</span>
          </div>
        </div>
      </header>

      {/* Main Content Area optimized for 360px+ */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-3 sm:px-6 py-4 space-y-4">
        {/* Progress Rail */}
        <div className="w-full h-1 bg-[var(--border)] rounded-full overflow-hidden">
          <div
            className="h-full bg-[var(--navy)] dark:bg-[var(--gold)] transition-all duration-200"
            style={{
              width: `${Math.round(((currentStation.index + 1) / state.totalStations) * 100)}%`,
            }}
          />
        </div>

        {/* Queued Network Recovery Banner */}
        {queuedSubmission && (
          <Card className="p-3 border-[var(--crimson)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2 text-xs text-[var(--crimson)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Queued Station {queuedSubmission.payload.stationIndex + 1} response awaiting
                network sync.
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void flushQueuedSubmission()}
              loading={submitting}
            >
              Retry Sync
            </Button>
          </Card>
        )}

        {/* Specimen Image */}
        {currentImgUrls ? (
          <div className="space-y-2">
            <ImageViewer
              src={currentImgUrls.zoom || currentImgUrls.display}
              alt={`Spot station ${currentStation.index + 1} specimen`}
              annotations={currentImgAnnotations}
              className="h-60 sm:h-80 w-full"
              watermarkText={profile?.email}
            />
            {currentStation.imageIds.length > 1 && (
              <div className="flex items-center gap-2 flex-wrap">
                {currentStation.imageIds.map((imgId, i) => (
                  <button
                    key={imgId}
                    type="button"
                    onClick={() => setActiveImageIdx(i)}
                    className={`min-h-[40px] px-3 text-xs rounded-[6px] border ${
                      i === activeImageIdx
                        ? 'border-[var(--gold)] bg-[var(--gold-soft)] font-semibold text-[var(--ink)]'
                        : 'border-[var(--border)] text-[var(--ink-muted)]'
                    }`}
                  >
                    Plate {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <Card className="p-4 text-xs text-[var(--ink-muted)]">
            No plate image attached to this station.
          </Card>
        )}

        {/* Station Prompt Stem */}
        {currentStation.stem && (
          <Card className="p-4 space-y-1">
            <p className="small-caps-label text-[var(--gold-ink)]">
              Station {currentStation.index + 1}
            </p>
            <p className="text-[15px] sm:text-base leading-relaxed text-[var(--ink)]">
              {currentStation.stem}
            </p>
          </Card>
        )}

        {/* Parts Input Form (min-h-44px + 16px font to avoid iOS zoom) */}
        <div className="space-y-3">
          {currentStation.parts.map((part) => (
            <Card key={part.key} className="p-4 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor={`part-input-${part.key}`}
                  className="text-sm font-semibold text-[var(--ink)]"
                >
                  {part.label}
                </label>
                <span className="text-xs font-mono-num text-[var(--ink-muted)] shrink-0">
                  {part.marks} {part.marks === 1 ? 'mark' : 'marks'}
                </span>
              </div>
              <p className="text-sm text-[var(--ink-muted)]">{part.prompt}</p>
              <input
                id={`part-input-${part.key}`}
                type="text"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                value={answers[part.key] ?? ''}
                onChange={(e) => updatePartAnswer(part.key, e.target.value)}
                placeholder="Type concise anatomical term…"
                className="w-full min-h-[44px] px-3 py-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-paper)] text-base text-[var(--ink)] focus:outline-none focus:border-[var(--gold)]"
              />
            </Card>
          ))}
        </div>

        {/* Optional Station Grid when back navigation is allowed */}
        {state.allowBackNavigation && (
          <Card className="p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="small-caps-label">Station Navigator</span>
              <button
                type="button"
                onClick={() => void handleFinishEarly()}
                className="text-xs font-medium text-[var(--crimson)] hover:underline min-h-[36px] px-2"
              >
                Finish & Submit All
              </button>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5">
              {Array.from({ length: state.totalStations }, (_, idx) => {
                const visited = state.visitedStations.find((v) => v.index === idx);
                const isActive = idx === currentStation.index;
                const answered =
                  visited && Object.values(visited.answers).some((v) => v.trim().length > 0);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => void handleNavigateStation(idx)}
                    className={`h-10 rounded-[6px] border text-xs font-mono-num font-medium transition-colors ${
                      isActive
                        ? 'bg-[var(--navy)] text-white border-[var(--navy)]'
                        : answered
                          ? 'bg-[var(--gold-soft)] text-[var(--ink)] border-[var(--gold)]'
                          : 'bg-[var(--bg-paper)] text-[var(--ink-muted)] border-[var(--border)]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </Card>
        )}

        {/* Primary Thumb-Friendly Submit Action */}
        <div className="pt-2 pb-6 space-y-2">
          <Button
            className="w-full min-h-[48px] text-base"
            onClick={() => void handleSubmitStation()}
            loading={submitting}
          >
            {isLastStation ? (
              <>
                <Check className="w-4 h-4" />
                Submit Final Station & Finish
              </>
            ) : (
              <>
                Submit & Next Station
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </Button>
          {!state.allowBackNavigation && (
            <p className="text-center text-xs text-[var(--ink-muted)]">
              Forward-only spot mode: submitted stations lock once you advance.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
