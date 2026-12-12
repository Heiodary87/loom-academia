import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ImageOff,
  ImagePlus,
  ShieldAlert,
  Square,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import {
  bulkUpdateImageRights,
  deleteImageSafely,
  listCourseImages,
  listCourses,
  signImageUrls,
  updateImageRights,
  uploadCourseImage,
} from '@/lib/dataService';
import { Button } from '@/components/ui/Button';
import { Card, SectionHeader } from '@/components/ui/Card';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { ImageViewer } from '@/components/ui/ImageViewer';
import { useToast } from '@/components/ui/Toast';
import type { ImageAsset, PermissionStatus } from '@shared/types';

export function ImagesPage() {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = profile?.role === 'superadmin' || profile?.role === 'admin';

  const [courseId, setCourseId] = useState('');
  const [filterUnused, setFilterUnused] = useState(false);
  const [filterRights, setFilterRights] = useState<'all' | PermissionStatus>('all');
  const [filterSource, setFilterSource] = useState<'all' | 'manual' | 'import'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [ownerOrSource, setOwnerOrSource] = useState('');
  const [licence, setLicence] = useState('Institutional Teaching Archive');
  const [permissionStatus, setPermissionStatus] = useState<PermissionStatus>('granted');
  const [attribution, setAttribution] = useState('');

  const [inspectImage, setInspectImage] = useState<ImageAsset | null>(null);
  const [editRightsTarget, setEditRightsTarget] = useState<ImageAsset | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ImageAsset | null>(null);
  const [signedUrls, setSignedUrls] = useState<
    Record<string, { thumb: string; display: string; zoom: string }>
  >({});
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => listCourses(false),
  });

  const activeCourseId = courseId || coursesQuery.data?.[0]?.id || '';

  const imagesQuery = useQuery({
    queryKey: ['images', activeCourseId],
    queryFn: () => listCourseImages(activeCourseId),
    enabled: Boolean(activeCourseId),
  });

  const images = useMemo(() => imagesQuery.data ?? [], [imagesQuery.data]);

  useEffect(() => {
    const ids = images.map((i) => i.id);
    if (ids.length === 0) {
      setSignedUrls({});
      setFailedThumbIds({});
      return;
    }
    let cancelled = false;
    void signImageUrls(ids).then((urls) => {
      if (!cancelled) {
        setFailedThumbIds({});
        setSignedUrls(urls);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [images]);

  const filteredImages = useMemo(() => {
    return images.filter((img) => {
      if (filterUnused && img.refCount > 0) return false;
      if (filterRights !== 'all' && img.rights.permissionStatus !== filterRights) return false;
      if (filterSource !== 'all') {
        const srcType = img.source?.type ?? 'manual';
        if (srcType !== filterSource) return false;
      }
      return true;
    });
  }, [images, filterUnused, filterRights, filterSource]);

  const selectedImages = useMemo(() => {
    const set = new Set(selectedIds);
    return filteredImages.filter((i) => set.has(i.id));
  }, [filteredImages, selectedIds]);

  const handleBulkRights = async (status: PermissionStatus) => {
    if (!profile || selectedImages.length === 0) return;
    setBulkBusy(true);
    try {
      const n = await bulkUpdateImageRights(selectedImages, status, profile);
      await qc.invalidateQueries({ queryKey: ['images', activeCourseId] });
      setSelectedIds([]);
      pushToast(`Marked ${n} image(s) as ${status}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bulk rights update failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!profile || !activeCourseId || !selectedFile) {
        throw new Error('Select a course and image file.');
      }
      const created = await uploadCourseImage({
        courseId: activeCourseId,
        file: selectedFile,
        rights: {
          ownerOrSource: ownerOrSource || 'Departmental Collection',
          licence,
          permissionStatus,
          attribution,
        },
        actor: profile,
      });
      return created;
    },
    onSuccess: async (created) => {
      const duplicate = images.some((i) => i.sha256 === created.sha256 && i.id !== created.id);
      await qc.invalidateQueries({ queryKey: ['images', activeCourseId] });
      setUploadOpen(false);
      setSelectedFile(null);
      pushToast(
        duplicate
          ? 'Image uploaded (note: matching SHA-256 already exists in this course).'
          : 'Image processed into thumb/display/zoom WebP variants.',
        duplicate ? 'info' : 'success'
      );
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    },
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Media & Rights Register"
        title="Image Repository"
        description="Server-processed WebP variants (thumb, display, zoom) with EXIF stripping, SHA-256 deduplication, rights tracking, and reference-safe deletion."
        action={
          isAdmin &&
          activeCourseId && (
            <Button onClick={() => setUploadOpen(true)}>
              <ImagePlus className="w-4 h-4" />
              Upload Image
            </Button>
          )
        }
      />

      <Card className="p-4 flex flex-wrap items-end gap-4">
        <div className="w-full sm:w-64">
          <Select
            label="Course"
            value={activeCourseId}
            onChange={(e) => setCourseId(e.target.value)}
          >
            {(coursesQuery.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="w-full sm:w-48">
          <Select
            label="Rights status"
            value={filterRights}
            onChange={(e) => setFilterRights(e.target.value as 'all' | PermissionStatus)}
          >
            <option value="all">All rights</option>
            <option value="granted">Granted</option>
            <option value="unknown">Unknown</option>
            <option value="restricted">Restricted</option>
          </Select>
        </div>

        <div className="w-full sm:w-44">
          <Select
            label="Source"
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value as 'all' | 'manual' | 'import')}
          >
            <option value="all">All sources</option>
            <option value="manual">Manual upload</option>
            <option value="import">Document import</option>
          </Select>
        </div>

        <label className="flex items-center gap-2 h-11 px-3 border border-[var(--border)] rounded-[6px] text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={filterUnused}
            onChange={(e) => setFilterUnused(e.target.checked)}
            className="h-4 w-4 accent-[var(--navy)]"
          />
          <span>Unused only (refCount = 0)</span>
        </label>
      </Card>

      {isAdmin && filteredImages.length > 0 && (
        <Card className="p-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-subtle)]">
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedImages.length === filteredImages.length
                    ? []
                    : filteredImages.map((i) => i.id)
                )
              }
              className="inline-flex items-center gap-2 font-medium text-[var(--ink)]"
            >
              {selectedImages.length === filteredImages.length ? (
                <CheckSquare className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" />
              ) : (
                <Square className="w-4 h-4 text-[var(--ink-muted)]" />
              )}
              <span>
                {selectedImages.length === filteredImages.length
                  ? 'Deselect all'
                  : `Select all (${filteredImages.length})`}
              </span>
            </button>
            {selectedImages.length > 0 && (
              <span className="font-mono-num text-[var(--ink-muted)]">
                · {selectedImages.length} selected
              </span>
            )}
          </div>
          {selectedImages.length > 0 && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                loading={bulkBusy}
                onClick={() => void handleBulkRights('granted')}
              >
                Grant Rights
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={bulkBusy}
                onClick={() => void handleBulkRights('restricted')}
              >
                Mark Restricted
              </Button>
            </div>
          )}
        </Card>
      )}

      {!activeCourseId ? (
        <EmptyState
          title="No course selected"
          description="Create a course first before uploading specimen images."
        />
      ) : imagesQuery.isLoading ? (
        <Card className="p-8 text-sm text-[var(--ink-muted)]">Loading repository…</Card>
      ) : filteredImages.length === 0 ? (
        <EmptyState
          title="No images match this filter"
          description="Upload a PNG, JPEG, or WebP specimen image to generate optimized display and zoom variants."
          action={
            isAdmin && (
              <Button onClick={() => setUploadOpen(true)}>
                <ImagePlus className="w-4 h-4" />
                Upload Image
              </Button>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredImages.map((img) => {
            const thumbUrl = signedUrls[img.id]?.thumb;
            const rightsColor =
              img.rights.permissionStatus === 'granted'
                ? 'text-[var(--forest)]'
                : img.rights.permissionStatus === 'restricted'
                ? 'text-[var(--crimson)]'
                : 'text-[var(--amber)]';

            const isSelected = selectedIds.includes(img.id);
            return (
              <Card key={img.id} className={`overflow-hidden flex flex-col ${isSelected ? 'border-[var(--gold)]' : ''}`}>
                <div className="aspect-[4/3] bg-[var(--bg-subtle)] relative overflow-hidden border-b border-[var(--border)]">
                  {failedThumbIds[img.id] ? (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-4 text-center">
                      <ImageOff className="w-5 h-5 text-[var(--ink-muted)]" strokeWidth={1.5} />
                      <span className="text-xs font-medium text-[var(--ink)]">Missing on server disk</span>
                      <span className="text-[11px] text-[var(--ink-muted)]">
                        Re-upload this image file to restore variants
                      </span>
                    </div>
                  ) : thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={img.rights.ownerOrSource || 'Specimen image'}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedThumbIds((prev) => ({ ...prev, [img.id]: true }))
                      }
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-[var(--ink-muted)]">
                      Signing URL…
                    </div>
                  )}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds((prev) =>
                          prev.includes(img.id)
                            ? prev.filter((x) => x !== img.id)
                            : [...prev, img.id]
                        )
                      }
                      aria-label={`Select image ${img.id}`}
                      className="absolute top-2 left-2 h-8 w-8 inline-flex items-center justify-center rounded-[6px] bg-[var(--bg-surface)]/95 border border-[var(--border)] text-[var(--ink)]"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-4 h-4 text-[var(--navy)] dark:text-[var(--gold)]" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--ink-muted)]" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectImage(img)}
                    aria-label="Inspect zoom viewer"
                    className="absolute bottom-2 right-2 h-9 px-2.5 inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--bg-surface)]/95 border border-[var(--border)] text-xs font-medium text-[var(--ink)] hover:border-[var(--gold)]"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    Inspect
                  </button>
                </div>

                <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[var(--ink)] truncate">
                        {img.rights.ownerOrSource || 'Unspecified source'}
                      </span>
                      <span className={`text-xs font-medium capitalize ${rightsColor}`}>
                        {img.rights.permissionStatus}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2 tabular-nums">
                      <span>
                        {img.width}×{img.height}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{(img.bytes / 1024).toFixed(0)} KB</span>
                      <span aria-hidden="true">·</span>
                      <span>Used in {img.refCount} question(s)</span>
                    </div>
                    <p className="text-[11px] font-mono-num text-[var(--ink-muted)] truncate">
                      SHA256: {img.sha256.slice(0, 16)}…
                    </p>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditRightsTarget(img);
                          setOwnerOrSource(img.rights.ownerOrSource);
                          setLicence(img.rights.licence);
                          setPermissionStatus(img.rights.permissionStatus);
                          setAttribution(img.rights.attribution ?? '');
                        }}
                      >
                        Edit Rights
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={img.refCount > 0}
                        title={
                          img.refCount > 0
                            ? 'Referenced by existing questions — unlink before deleting'
                            : 'Delete unused image'
                        }
                        onClick={() => setDeleteTarget(img)}
                        className="text-[var(--crimson)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Upload Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Specimen Image"
        description="Files are validated by magic bytes, stripped of EXIF/GPS, and converted to thumb, display, and zoom WebP variants."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void uploadMutation.mutateAsync();
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-[var(--ink)]">
              Image file (PNG, JPEG, or WebP, max 20 MB)
            </label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              required
              className="w-full text-sm file:mr-3 file:py-2 file:px-4 file:rounded-[6px] file:border file:border-[var(--border)] file:bg-[var(--bg-subtle)] file:text-[var(--ink)]"
            />
          </div>

          <Input
            label="Owner / Source"
            value={ownerOrSource}
            onChange={(e) => setOwnerOrSource(e.target.value)}
            placeholder="e.g., University Anatomy Dissection Lab"
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Licence"
              value={licence}
              onChange={(e) => setLicence(e.target.value)}
              placeholder="CC-BY-NC 4.0 / Internal"
              required
            />
            <Select
              label="Permission status"
              value={permissionStatus}
              onChange={(e) => setPermissionStatus(e.target.value as PermissionStatus)}
            >
              <option value="granted">Granted</option>
              <option value="unknown">Unknown</option>
              <option value="restricted">Restricted</option>
            </Select>
          </div>

          <Textarea
            label="Attribution / Notes (optional)"
            rows={2}
            value={attribution}
            onChange={(e) => setAttribution(e.target.value)}
          />

          {permissionStatus !== 'granted' && (
            <div className="flex items-start gap-2 p-3 rounded-[6px] bg-[var(--amber)]/10 border border-[var(--amber)]/40 text-xs text-[var(--amber)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Images without &quot;Granted&quot; permission trigger a rights warning when publishing questions.</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={uploadMutation.isPending}>
              Upload & Process
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Rights Modal */}
      <Modal
        open={Boolean(editRightsTarget)}
        onClose={() => setEditRightsTarget(null)}
        title="Edit Image Rights Register"
      >
        <div className="space-y-4">
          <Input
            label="Owner / Source"
            value={ownerOrSource}
            onChange={(e) => setOwnerOrSource(e.target.value)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Licence" value={licence} onChange={(e) => setLicence(e.target.value)} />
            <Select
              label="Permission status"
              value={permissionStatus}
              onChange={(e) => setPermissionStatus(e.target.value as PermissionStatus)}
            >
              <option value="granted">Granted</option>
              <option value="unknown">Unknown</option>
              <option value="restricted">Restricted</option>
            </Select>
          </div>
          <Textarea
            label="Attribution"
            rows={2}
            value={attribution}
            onChange={(e) => setAttribution(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditRightsTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!profile || !editRightsTarget) return;
                await updateImageRights(
                  editRightsTarget.id,
                  { ownerOrSource, licence, permissionStatus, attribution },
                  profile
                );
                await qc.invalidateQueries({ queryKey: ['images', activeCourseId] });
                setEditRightsTarget(null);
                pushToast('Image rights updated.', 'success');
              }}
            >
              Save Rights
            </Button>
          </div>
        </div>
      </Modal>

      {/* Zoom Inspection Modal */}
      <Modal
        open={Boolean(inspectImage)}
        onClose={() => setInspectImage(null)}
        title={inspectImage?.rights.ownerOrSource || 'Image Inspection'}
        maxWidthClass="max-w-4xl"
      >
        {inspectImage && (
          <div className="space-y-3">
            <ImageViewer
              src={signedUrls[inspectImage.id]?.zoom ?? signedUrls[inspectImage.id]?.display ?? ''}
              alt={inspectImage.rights.ownerOrSource || 'Specimen'}
              className="h-[60vh]"
            />
            <div className="flex flex-wrap items-center justify-between text-xs text-[var(--ink-muted)] tabular-nums">
              <span>
                Dimensions: {inspectImage.width}×{inspectImage.height} · Licence: {inspectImage.rights.licence}
              </span>
              <span className="flex items-center gap-1">
                {inspectImage.rights.permissionStatus === 'granted' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--forest)]" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 text-[var(--amber)]" />
                )}
                Permission: {inspectImage.rights.permissionStatus}
              </span>
            </div>
          </div>
        )}
      </Modal>

      {/* Safe Delete Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Unused Image"
        description="This permanently removes the image metadata and processed variants from the server."
        confirmLabel="Delete Image"
        confirmPhrase="DELETE"
        danger
        onConfirm={async () => {
          if (!profile || !deleteTarget) return;
          try {
            await deleteImageSafely(deleteTarget.id, profile);
            await qc.invalidateQueries({ queryKey: ['images', activeCourseId] });
            setDeleteTarget(null);
            pushToast('Unused image deleted.', 'info');
          } catch (err) {
            pushToast(err instanceof Error ? err.message : 'Delete blocked.', 'error');
          }
        }}
      />
    </div>
  );
}
