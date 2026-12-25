import React, { useEffect, useRef, useState } from 'react';
import { GripHorizontal, X } from 'lucide-react';

interface DraggableModalProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
  className?: string;
  backdropClassName?: string;
  closeOnBackdrop?: boolean;
  hideHeader?: boolean;
  headerRight?: React.ReactNode;
  bodyClassName?: string;
}

/**
 * Reusable draggable modal popup. Drag from the header bar (mouse or touch)
 * to reposition anywhere inside the viewport while staying visible.
 */
export const DraggableModal: React.FC<DraggableModalProps> = ({
  title,
  subtitle,
  onClose,
  maxWidthClass = 'max-w-md',
  children,
  className = '',
  backdropClassName = 'bg-slate-950/55',
  closeOnBackdrop = true,
  hideHeader = false,
  headerRight,
  bodyClassName = 'p-5',
}) => {
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const maxX = Math.max(120, Math.floor(window.innerWidth * 0.45));
      const maxY = Math.max(100, Math.floor(window.innerHeight * 0.45));
      const nextX = Math.max(-maxX, Math.min(maxX, dragRef.current.originX + dx));
      const nextY = Math.max(-maxY, Math.min(maxY, dragRef.current.originY + dy));
      setOffset({ x: nextX, y: nextY });
    };
    const handleUp = () => {
      dragRef.current.active = false;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, []);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea, a, label')) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${backdropClassName}`}
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
        className={`max-h-[90vh] w-full ${maxWidthClass} flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl ${className}`}
      >
        {!hideHeader && (
          <div
            onPointerDown={handleHeaderPointerDown}
            title="ລາກເພື່ອຍ້າຍໜ້າຕ່າງປັອບອັບ"
            className="flex cursor-move select-none items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-3 touch-none"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" />
                {title && (
                  <h3 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                    {title}
                  </h3>
                )}
              </div>
              {subtitle && <div className="mt-0.5 pl-6 text-xs text-slate-500">{subtitle}</div>}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerRight}
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
                title="ປິດ"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        <div className={`overflow-y-auto ${bodyClassName}`}>{children}</div>
      </div>
    </div>
  );
};
