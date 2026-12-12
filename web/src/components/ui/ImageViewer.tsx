import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImageOff, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { ImageAnnotation } from '@shared/types';

interface ImageViewerProps {
  src: string;
  alt: string;
  annotations?: ImageAnnotation[];
  aspectRatio?: number;
  className?: string;
  interactivePlaceMode?: 'pin' | 'arrow' | null;
  onPlaceAnnotation?: (coords: { x: number; y: number; x2?: number; y2?: number }) => void;
  watermarkText?: string;
}

export function ImageViewer({
  src,
  alt,
  annotations = [],
  aspectRatio,
  className = '',
  interactivePlaceMode = null,
  onPlaceAnnotation,
  watermarkText,
}: ImageViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [pendingArrowStart, setPendingArrowStart] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setLoadError(false);
  }, [src]);
  const draggingRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const reset = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback((delta: number) => {
    setScale((s) => Math.min(5, Math.max(1, Number((s + delta).toFixed(2)))));
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.2 : -0.2;
    zoomBy(factor);
  };

  const toNormalized = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2 + offset.x;
    const centerY = rect.top + rect.height / 2 + offset.y;
    const x = (clientX - centerX) / (rect.width * scale) + 0.5;
    const y = (clientY - centerY) / (rect.height * scale) + 0.5;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (interactivePlaceMode && onPlaceAnnotation) {
      const coords = toNormalized(e.clientX, e.clientY);
      if (!coords) return;
      if (interactivePlaceMode === 'pin') {
        onPlaceAnnotation({ x: coords.x, y: coords.y });
      } else if (interactivePlaceMode === 'arrow') {
        if (!pendingArrowStart) {
          setPendingArrowStart(coords);
        } else {
          onPlaceAnnotation({
            x: pendingArrowStart.x,
            y: pendingArrowStart.y,
            x2: coords.x,
            y2: coords.y,
          });
          setPendingArrowStart(null);
        }
      }
      return;
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      draggingRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        origX: offset.x,
        origY: offset.y,
      };
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (p0 && p1) {
        pinchDistRef.current = Math.hypot(p0.x - p1.x, p0.y - p1.y);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (p0 && p1) {
        const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y);
        const diff = (dist - pinchDistRef.current) * 0.01;
        pinchDistRef.current = dist;
        setScale((s) => Math.min(5, Math.max(1, Number((s + diff).toFixed(2)))));
      }
      return;
    }

    if (draggingRef.current.active && scale > 1) {
      setOffset({
        x: draggingRef.current.origX + (e.clientX - draggingRef.current.startX),
        y: draggingRef.current.origY + (e.clientY - draggingRef.current.startY),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    draggingRef.current.active = false;
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen?.();
      setFullscreen(true);
    } else {
      await document.exitFullscreen?.();
      setFullscreen(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden bg-[var(--bg-subtle)] border border-[var(--border)] rounded-[6px] select-none ${className}`}
      style={aspectRatio ? { aspectRatio: String(aspectRatio) } : undefined}
      onWheel={handleWheel}
      onDoubleClick={() => (scale > 1 ? reset() : setScale(2))}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className={`w-full h-full flex items-center justify-center touch-none ${
          interactivePlaceMode ? 'cursor-crosshair' : scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
        }`}
        style={{
          transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          transformOrigin: 'center center',
        }}
      >
        <div className="relative w-full h-full flex items-center justify-center">
          {!src || loadError ? (
            <div className="flex flex-col items-center justify-center gap-2 p-6 text-center max-w-sm">
              <ImageOff className="w-7 h-7 text-[var(--ink-muted)]" strokeWidth={1.5} />
              <p className="text-xs font-medium text-[var(--ink)]">Specimen image file unavailable</p>
              <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
                The image binary could not be loaded from server storage. If this was a custom upload before a workspace reset, re-upload it in the Image Repository.
              </p>
            </div>
          ) : (
            <img
              src={src}
              alt={alt}
              referrerPolicy="no-referrer"
              draggable={false}
              onLoad={() => setLoadError(false)}
              onError={() => setLoadError(true)}
              className="max-w-full max-h-full w-full h-full object-contain pointer-events-none"
            />
          )}
          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <defs>
              <marker id="loom-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L0,6 L7,3 z" fill="#8B1E2D" />
              </marker>
            </defs>
            {annotations.map((ann) => {
              const x1 = ann.x * 1000;
              const y1 = ann.y * 1000;
              if (ann.type === 'arrow' && ann.x2 !== undefined && ann.y2 !== undefined) {
                const x2 = ann.x2 * 1000;
                const y2 = ann.y2 * 1000;
                return (
                  <g key={ann.id}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="#FFFFFF"
                      strokeWidth="7"
                      strokeLinecap="round"
                    />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="#8B1E2D"
                      strokeWidth="4"
                      strokeLinecap="round"
                      markerEnd="url(#loom-arrow)"
                    />
                    <circle cx={x1} cy={y1} r="18" fill="#14284B" stroke="#B08D3C" strokeWidth="3" />
                    <text
                      x={x1}
                      y={y1 + 5}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="16"
                      fontWeight="700"
                    >
                      {ann.label}
                    </text>
                  </g>
                );
              }
              if (ann.type === 'outline' && ann.x2 !== undefined && ann.y2 !== undefined) {
                const rx = Math.min(x1, ann.x2 * 1000);
                const ry = Math.min(y1, ann.y2 * 1000);
                const rw = Math.abs(ann.x2 * 1000 - x1);
                const rh = Math.abs(ann.y2 * 1000 - y1);
                return (
                  <g key={ann.id}>
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill="rgba(176, 141, 60, 0.12)"
                      stroke="#B08D3C"
                      strokeWidth="4"
                    />
                    <text x={rx + 8} y={ry + 22} fill="#14284B" fontSize="18" fontWeight="700">
                      {ann.label}
                    </text>
                  </g>
                );
              }
              return (
                <g key={ann.id}>
                  <circle cx={x1} cy={y1} r="20" fill="#14284B" stroke="#D4B062" strokeWidth="3.5" />
                  <text
                    x={x1}
                    y={y1 + 6}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontSize="17"
                    fontWeight="700"
                  >
                    {ann.label}
                  </text>
                </g>
              );
            })}
            {pendingArrowStart && (
              <circle
                cx={pendingArrowStart.x * 1000}
                cy={pendingArrowStart.y * 1000}
                r="14"
                fill="rgba(139,30,45,0.4)"
                stroke="#8B1E2D"
                strokeWidth="3"
              />
            )}
          </svg>
        </div>
      </div>

      {watermarkText && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-15 -rotate-12 text-xs font-mono-num text-[var(--ink)] select-none"
        >
          {watermarkText}
        </div>
      )}

      <div
        className="absolute bottom-2 right-2 flex items-center gap-1 p-1 bg-[var(--bg-surface)]/95 border border-[var(--border)] rounded-[6px] shadow-sm"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => zoomBy(-0.5)}
          aria-label="Zoom out"
          className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] hover:bg-[var(--bg-subtle)] text-[var(--ink)]"
        >
          <ZoomOut className="w-4 h-4" strokeWidth={1.5} />
        </button>
        <span className="px-1.5 text-xs font-mono-num text-[var(--ink-muted)]">
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(0.5)}
          aria-label="Zoom in"
          className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] hover:bg-[var(--bg-subtle)] text-[var(--ink)]"
        >
          <ZoomIn className="w-4 h-4" strokeWidth={1.5} />
        </button>
        <button
          type="button"
          onClick={reset}
          aria-label="Reset zoom"
          className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] hover:bg-[var(--bg-subtle)] text-[var(--ink)]"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
        </button>
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] hover:bg-[var(--bg-subtle)] text-[var(--ink)]"
        >
          {fullscreen ? <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.5} /> : <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.5} />}
        </button>
      </div>
    </div>
  );
}
