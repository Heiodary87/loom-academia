import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FolderInput,
  GripVertical,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  createCourse,
  createTaxonomyNode,
  deleteEmptyTaxonomyNode,
  listCourses,
  listTaxonomyNodes,
  moveTaxonomyNode,
  reorderTaxonomySiblings,
  updateCourse,
  updateTaxonomyNode,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import type { Course, EnrolmentMode, TaxonomyNode } from '@shared/types';

export function CoursesPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);

  // Course form fields
  const [cName, setCName] = useState('');
  const [cCode, setCCode] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cMode, setCMode] = useState<EnrolmentMode>('invite');
  const [cEnrolCode, setCEnrolCode] = useState('');
  const [cRights, setCRights] = useState(false);
  const [cConfusables, setCConfusables] = useState('ileum, ilium, ulna, ulnar, humerus, humeral');

  // Taxonomy node state
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [nodeParentId, setNodeParentId] = useState<string | null>(null);
  const [editingNode, setEditingNode] = useState<TaxonomyNode | null>(null);
  const [nodeName, setNodeName] = useState('');
  const [nodeLabel, setNodeLabel] = useState('Topic');

  const [moveNodeTarget, setMoveNodeTarget] = useState<TaxonomyNode | null>(null);
  const [moveNewParent, setMoveNewParent] = useState<string>('');
  const [deleteNodeTarget, setDeleteNodeTarget] = useState<TaxonomyNode | null>(null);
  const [dragNodeId, setDragNodeId] = useState<string | null>(null);

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(false),
  });

  const activeCourse = useMemo(() => {
    const list = coursesQuery.data ?? [];
    if (!list.length) return null;
    return list.find((c) => c.id === selectedCourseId) ?? list[0] ?? null;
  }, [coursesQuery.data, selectedCourseId]);

  const nodesQuery = useQuery({
    queryKey: ['taxonomy', activeCourse?.id],
    queryFn: () => listTaxonomyNodes(activeCourse!.id, false),
    enabled: Boolean(activeCourse?.id),
  });

  const nodes = useMemo(() => nodesQuery.data ?? [], [nodesQuery.data]);

  const childrenMap = useMemo(() => {
    const map = new Map<string, TaxonomyNode[]>();
    for (const n of nodes) {
      const key = n.parentId ?? '__root__';
      const arr = map.get(key) ?? [];
      arr.push(n);
      map.set(key, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.order - b.order);
    }
    return map;
  }, [nodes]);

  const openNewCourse = () => {
    setEditingCourse(null);
    setCName('');
    setCCode('');
    setCDesc('');
    setCMode('invite');
    setCEnrolCode('');
    setCRights(false);
    setCConfusables('ileum, ilium, ulna, ulnar, humerus, humeral, perineal, peroneal');
    setCourseModalOpen(true);
  };

  const openEditCourse = (c: Course) => {
    setEditingCourse(c);
    setCName(c.name);
    setCCode(c.code ?? '');
    setCDesc(c.description);
    setCMode(c.enrolmentMode);
    setCEnrolCode('');
    setCRights(c.rightsConfirmed);
    setCConfusables((c.confusableTerms ?? []).join(', '));
    setCourseModalOpen(true);
  };

  const saveCourseMutation = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error('Not signed in');
      const confusables = cConfusables
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (editingCourse) {
        await updateCourse(
          editingCourse.id,
          {
            name: cName,
            code: cCode,
            description: cDesc,
            enrolmentMode: cMode,
            enrolmentCode: cEnrolCode || undefined,
            rightsConfirmed: cRights,
            confusableTerms: confusables,
          },
          profile
        );
        return editingCourse.id;
      }

      const id = await createCourse(
        {
          name: cName,
          code: cCode,
          description: cDesc,
          enrolmentMode: cMode,
          enrolmentCode: cEnrolCode || undefined,
          rightsConfirmed: cRights,
          confusableTerms: confusables,
          formatDefaults: {
            questionCount: 30,
            secondsPerQuestion: 45,
            partsPerQuestion: 2,
            marksPerPart: 1,
            graceMs: 1500,
            allowBackNavigation: false,
          },
        },
        profile
      );
      return id;
    },
    onSuccess: async (id) => {
      await qc.invalidateQueries({ queryKey: ['courses'] });
      setSelectedCourseId(id);
      setCourseModalOpen(false);
      pushToast(editingCourse ? 'Course updated.' : 'Course created.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Failed to save course.', 'error');
    },
  });

  const saveNodeMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeCourse) throw new Error('Select a course first.');
      if (editingNode) {
        await updateTaxonomyNode(
          activeCourse.id,
          editingNode.id,
          { name: nodeName, label: nodeLabel },
          profile
        );
      } else {
        await createTaxonomyNode(
          activeCourse.id,
          { name: nodeName, parentId: nodeParentId, label: nodeLabel },
          nodes,
          profile
        );
      }
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse?.id] });
      setNodeModalOpen(false);
      if (nodeParentId) setExpanded((e) => ({ ...e, [nodeParentId]: true }));
      pushToast(editingNode ? 'Topic updated.' : 'Topic added.', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Could not save topic.', 'error');
    },
  });

  const handleReorder = async (node: TaxonomyNode, direction: -1 | 1) => {
    if (!profile || !activeCourse) return;
    const siblings = [...(childrenMap.get(node.parentId ?? '__root__') ?? [])];
    const idx = siblings.findIndex((s) => s.id === node.id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= siblings.length) return;
    const [removed] = siblings.splice(idx, 1);
    if (!removed) return;
    siblings.splice(targetIdx, 0, removed);
    try {
      await reorderTaxonomySiblings(
        activeCourse.id,
        siblings.map((s) => s.id),
        profile
      );
      await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Reorder failed.', 'error');
    }
  };

  const handleDropOnSibling = async (targetNode: TaxonomyNode) => {
    if (!dragNodeId || dragNodeId === targetNode.id || !profile || !activeCourse) return;
    const dragged = nodes.find((n) => n.id === dragNodeId);
    setDragNodeId(null);
    if (!dragged) return;

    if (dragged.parentId === targetNode.parentId) {
      const siblings = [...(childrenMap.get(targetNode.parentId ?? '__root__') ?? [])];
      const fromIdx = siblings.findIndex((s) => s.id === dragged.id);
      const toIdx = siblings.findIndex((s) => s.id === targetNode.id);
      if (fromIdx < 0 || toIdx < 0) return;
      const [item] = siblings.splice(fromIdx, 1);
      if (!item) return;
      siblings.splice(toIdx, 0, item);
      await reorderTaxonomySiblings(
        activeCourse.id,
        siblings.map((s) => s.id),
        profile
      );
      await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
      pushToast('Topic order updated.', 'success');
    } else {
      try {
        await moveTaxonomyNode(activeCourse.id, dragged.id, targetNode.id, nodes, profile);
        await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
        setExpanded((e) => ({ ...e, [targetNode.id]: true }));
        pushToast(`Moved "${dragged.name}" under "${targetNode.name}".`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Move failed.', 'error');
      }
    }
  };

  const renderTreeNodes = (parentKey: string, level = 0): React.ReactNode => {
    const list = childrenMap.get(parentKey) ?? [];
    if (list.length === 0) return null;

    return (
      <div className={level > 0 ? 'ml-5 pl-3 border-l border-[var(--border)] space-y-1.5 mt-1.5' : 'space-y-1.5'}>
        {list.map((node, idx) => {
          const kids = childrenMap.get(node.id) ?? [];
          const isOpen = expanded[node.id] ?? true;

          return (
            <div key={node.id}>
              <div
                draggable={isAdmin}
                onDragStart={() => setDragNodeId(node.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => void handleDropOnSibling(node)}
                className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-surface)] hover:border-[var(--gold)] transition-colors ${
                  node.status === 'archived' ? 'opacity-60' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isAdmin && (
                    <GripVertical className="w-4 h-4 text-[var(--ink-muted)] cursor-grab shrink-0" />
                  )}
                  <button
                    type="button"
                    onClick={() => setExpanded((e) => ({ ...e, [node.id]: !isOpen }))}
                    aria-label={isOpen ? 'Collapse topic' : 'Expand topic'}
                    className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    {kids.length > 0 ? (
                      isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--gold)]" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <span className="font-medium text-sm text-[var(--ink)]">{node.name}</span>
                    <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                      {node.label && <span>{node.label}</span>}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{node.questionCount} questions</span>
                      {node.status === 'archived' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--amber)]">Archived</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => void handleReorder(node, -1)}
                      title="Move up"
                      aria-label="Move topic up"
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === list.length - 1}
                      onClick={() => void handleReorder(node, 1)}
                      title="Move down"
                      aria-label="Move topic down"
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)] disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNode(null);
                        setNodeParentId(node.id);
                        setNodeName('');
                        setNodeLabel('Subtopic');
                        setNodeModalOpen(true);
                      }}
                      title="Add subtopic"
                      aria-label="Add subtopic"
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)] text-[var(--navy)] dark:text-[var(--gold)]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNode(node);
                        setNodeParentId(node.parentId);
                        setNodeName(node.name);
                        setNodeLabel(node.label ?? 'Topic');
                        setNodeModalOpen(true);
                      }}
                      title="Rename topic"
                      aria-label="Rename topic"
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoveNodeTarget(node);
                        setMoveNewParent(node.parentId ?? '');
                      }}
                      title="Move to another parent"
                      aria-label="Move topic"
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)]"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!profile || !activeCourse) return;
                        await updateTaxonomyNode(
                          activeCourse.id,
                          node.id,
                          { status: node.status === 'active' ? 'archived' : 'active' },
                          profile
                        );
                        await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
                      }}
                      title={node.status === 'active' ? 'Archive topic' : 'Restore topic'}
                      aria-label={node.status === 'active' ? 'Archive topic' : 'Restore topic'}
                      className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)]"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    {node.questionCount === 0 && kids.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setDeleteNodeTarget(node)}
                        title="Delete empty topic"
                        aria-label="Delete empty topic"
                        className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)] text-[var(--crimson)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {isOpen && renderTreeNodes(node.id, level + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Curriculum Architecture"
        title="Courses & Taxonomy"
        description="Configure academic courses, content-rights confirmation, and arbitrary-depth topic trees."
        action={
          isAdmin && (
            <Button onClick={openNewCourse}>
              <Plus className="w-4 h-4" />
              New Course
            </Button>
          )
        }
      />

      {coursesQuery.isLoading ? (
        <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading courses…</Card>
      ) : (coursesQuery.data?.length ?? 0) === 0 ? (
        <EmptyState
          title="No courses created yet"
          description="Create your first course (such as Human Anatomy) and define its system/topic taxonomy tree."
          action={
            isAdmin && (
              <Button onClick={openNewCourse}>
                <Plus className="w-4 h-4" />
                Create First Course
              </Button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Course List */}
          <div className="lg:col-span-4 space-y-3">
            {(coursesQuery.data ?? []).map((course) => {
              const selected = activeCourse?.id === course.id;
              return (
                <Card
                  key={course.id}
                  onClick={() => setSelectedCourseId(course.id)}
                  className={`p-4 cursor-pointer transition-colors ${
                    selected ? 'border-[var(--gold)] ring-1 ring-[var(--gold)]' : 'hover:border-[var(--gold)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <h2 className="text-lg text-[var(--ink)] truncate">{course.name}</h2>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                        {course.code && <span className="font-mono-num">{course.code}</span>}
                        {course.code && <span aria-hidden="true">·</span>}
                        <span className="capitalize">{course.enrolmentMode} enrolment</span>
                        <span aria-hidden="true">·</span>
                        <span className={course.status === 'archived' ? 'text-[var(--amber)]' : 'text-[var(--forest)]'}>
                          {course.status}
                        </span>
                      </div>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditCourse(course);
                        }}
                        aria-label={`Edit ${course.name}`}
                        className="h-8 w-8 inline-flex items-center justify-center rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {course.description && (
                    <p className="text-xs text-[var(--ink-muted)] mt-2 line-clamp-2">{course.description}</p>
                  )}
                  <div className="mt-3 pt-2 border-t border-[var(--border)] flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5">
                      <ShieldCheck
                        className={`w-3.5 h-3.5 ${
                          course.rightsConfirmed ? 'text-[var(--forest)]' : 'text-[var(--amber)]'
                        }`}
                      />
                      <span className={course.rightsConfirmed ? 'text-[var(--forest)]' : 'text-[var(--amber)]'}>
                        {course.rightsConfirmed ? 'Rights confirmed' : 'Rights pending'}
                      </span>
                    </span>
                  </div>
                </Card>
              );
            })}
          </div>

          {/* Selected Course Taxonomy Tree */}
          <Card className="lg:col-span-8 p-5 space-y-4">
            {activeCourse && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
                  <div>
                    <p className="small-caps-label">Taxonomy Tree</p>
                    <h2 className="text-xl text-[var(--ink)]">{activeCourse.name}</h2>
                    <p className="text-xs text-[var(--ink-muted)]">
                      Drag topics to reorder or nest under another topic, or use the inline tree actions.
                    </p>
                  </div>
                  {isAdmin && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingNode(null);
                        setNodeParentId(null);
                        setNodeName('');
                        setNodeLabel('System');
                        setNodeModalOpen(true);
                      }}
                    >
                      <Plus className="w-4 h-4" />
                      Add Root Topic
                    </Button>
                  )}
                </div>

                {nodesQuery.isLoading ? (
                  <p className="text-sm text-[var(--ink-muted)] py-6">Loading taxonomy tree…</p>
                ) : nodes.length === 0 ? (
                  <EmptyState
                    title="Empty taxonomy tree"
                    description="Add top-level systems or units (for example: Thorax, Upper Limb, Neuroanatomy) and nest subtopics inside them."
                    action={
                      isAdmin && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setEditingNode(null);
                            setNodeParentId(null);
                            setNodeName('');
                            setNodeLabel('System');
                            setNodeModalOpen(true);
                          }}
                        >
                          <Plus className="w-4 h-4" />
                          Add First System / Topic
                        </Button>
                      )
                    }
                  />
                ) : (
                  renderTreeNodes('__root__')
                )}
              </>
            )}
          </Card>
        </div>
      )}

      {/* Course Create/Edit Modal */}
      <Modal
        open={courseModalOpen}
        onClose={() => setCourseModalOpen(false)}
        title={editingCourse ? 'Edit Course' : 'Create New Course'}
        description="Courses isolate content, taxonomy, enrollments, and assessment defaults."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveCourseMutation.mutateAsync();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <Input
                label="Course name"
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Human Gross Anatomy"
                required
              />
            </div>
            <Input
              label="Code"
              value={cCode}
              onChange={(e) => setCCode(e.target.value)}
              placeholder="ANAT 101"
            />
          </div>

          <Textarea
            label="Description"
            rows={3}
            value={cDesc}
            onChange={(e) => setCDesc(e.target.value)}
            placeholder="Course overview and scope…"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Enrolment mode"
              value={cMode}
              onChange={(e) => setCMode(e.target.value as EnrolmentMode)}
            >
              <option value="invite">Admin invite only</option>
              <option value="code">Self-enrol with course code</option>
              <option value="open">Open self-enrolment</option>
            </Select>
            {cMode === 'code' && (
              <Input
                label={editingCourse ? 'New course code (leave blank to keep)' : 'Course enrolment code'}
                value={cEnrolCode}
                onChange={(e) => setCEnrolCode(e.target.value)}
                placeholder="ANAT2026"
                required={!editingCourse}
              />
            )}
          </div>

          <Input
            label="Confusable terms (comma-separated)"
            value={cConfusables}
            onChange={(e) => setCConfusables(e.target.value)}
            hint="Typo tolerance is always blocked for these anatomical pairs."
          />

          <label className="flex items-start gap-2.5 p-3 rounded-[6px] bg-[var(--bg-subtle)] border border-[var(--border)] text-xs text-[var(--ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={cRights}
              onChange={(e) => setCRights(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--navy)]"
            />
            <span>
              <strong>Content rights confirmation:</strong> I confirm that all instructional materials and images
              published in this course are owned by our institution or properly licensed/permitted for enrolled
              educational use. (Required before publishing questions.)
            </span>
          </label>

          {editingCourse && (
            <div className="flex items-center justify-between pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={async () => {
                  if (!profile) return;
                  await updateCourse(
                    editingCourse.id,
                    { status: editingCourse.status === 'active' ? 'archived' : 'active' },
                    profile
                  );
                  await qc.invalidateQueries({ queryKey: ['courses'] });
                  setCourseModalOpen(false);
                  pushToast(
                    editingCourse.status === 'active' ? 'Course archived.' : 'Course restored.',
                    'info'
                  );
                }}
              >
                {editingCourse.status === 'active' ? 'Archive Course' : 'Restore Course'}
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCourseModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveCourseMutation.isPending}>
              {editingCourse ? 'Save Changes' : 'Create Course'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Node Create/Rename Modal */}
      <Modal
        open={nodeModalOpen}
        onClose={() => setNodeModalOpen(false)}
        title={editingNode ? 'Edit Topic' : nodeParentId ? 'Add Child Subtopic' : 'Add Root Topic'}
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveNodeMutation.mutateAsync();
          }}
          className="space-y-4"
        >
          <Input
            label="Topic name"
            value={nodeName}
            onChange={(e) => setNodeName(e.target.value)}
            placeholder="e.g., Cardiovascular System / Mediastinum"
            required
            autoFocus
          />
          <Input
            label="Hierarchy label (optional)"
            value={nodeLabel}
            onChange={(e) => setNodeLabel(e.target.value)}
            placeholder="System, Region, Topic, or Subtopic"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setNodeModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveNodeMutation.isPending}>
              Save Topic
            </Button>
          </div>
        </form>
      </Modal>

      {/* Move Node Modal */}
      <Modal
        open={Boolean(moveNodeTarget)}
        onClose={() => setMoveNodeTarget(null)}
        title={`Move "${moveNodeTarget?.name ?? ''}"`}
        description="Select a new parent topic or move to root level. Descendant depths update automatically."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <Select
            label="Destination parent"
            value={moveNewParent}
            onChange={(e) => setMoveNewParent(e.target.value)}
          >
            <option value="">Root level (no parent)</option>
            {nodes
              .filter(
                (n) =>
                  moveNodeTarget &&
                  n.id !== moveNodeTarget.id &&
                  !n.path.includes(moveNodeTarget.id)
              )
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {'— '.repeat(n.depth)}
                  {n.name}
                </option>
              ))}
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setMoveNodeTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!profile || !activeCourse || !moveNodeTarget) return;
                try {
                  await moveTaxonomyNode(
                    activeCourse.id,
                    moveNodeTarget.id,
                    moveNewParent || null,
                    nodes,
                    profile
                  );
                  await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
                  setMoveNodeTarget(null);
                  pushToast('Topic moved.', 'success');
                } catch (err) {
                  pushToast(err instanceof Error ? err.message : 'Move failed.', 'error');
                }
              }}
            >
              Move Topic
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Empty Node Confirmation */}
      <ConfirmModal
        open={Boolean(deleteNodeTarget)}
        onClose={() => setDeleteNodeTarget(null)}
        title="Delete empty topic"
        description={`This permanently deletes "${deleteNodeTarget?.name ?? ''}".`}
        confirmLabel="Delete Topic"
        confirmPhrase="DELETE"
        danger
        onConfirm={async () => {
          if (!profile || !activeCourse || !deleteNodeTarget) return;
          try {
            await deleteEmptyTaxonomyNode(activeCourse.id, deleteNodeTarget.id, nodes, profile);
            await qc.invalidateQueries({ queryKey: ['taxonomy', activeCourse.id] });
            setDeleteNodeTarget(null);
            pushToast('Topic deleted.', 'info');
          } catch (err) {
            pushToast(err instanceof Error ? err.message : 'Could not delete topic.', 'error');
          }
        }}
      />
    </div>
  );
}
