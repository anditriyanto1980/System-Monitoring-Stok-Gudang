import React, { useState, useMemo, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';

export interface PaginationResult<T> {
  paginatedItems: T[];
  currentPage: number;
  setCurrentPage: React.Dispatch<React.SetStateAction<number>>;
  pageSize: number;
  setPageSize: (size: number) => void;
  totalItems: number;
  totalPages: number;
  startIndex: number; // 0-based inclusive
  endIndex: number; // 0-based exclusive
}

/**
 * Reusable client-side pagination hook for any data array.
 * pageSize === 0 means show all rows ("Semua").
 */
export function usePagination<T>(
  items: T[],
  defaultPageSize: number = 20
): PaginationResult<T> {
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSizeState] = useState<number>(defaultPageSize);

  const totalItems = items.length;
  const effectivePageSize = pageSize <= 0 ? Math.max(1, totalItems) : pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / effectivePageSize));

  // Keep currentPage within valid bounds whenever list length or page size changes
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setCurrentPage(1);
  };

  const startIndex = pageSize <= 0 ? 0 : (currentPage - 1) * pageSize;
  const endIndex = pageSize <= 0 ? totalItems : Math.min(startIndex + pageSize, totalItems);

  const paginatedItems = useMemo(() => {
    if (pageSize <= 0) return items;
    return items.slice(startIndex, endIndex);
  }, [items, pageSize, startIndex, endIndex]);

  return {
    paginatedItems,
    currentPage,
    setCurrentPage,
    pageSize,
    setPageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}

interface TablePaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  compact?: boolean;
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  itemLabel = 'data',
  compact = false,
}) => {
  if (totalItems === 0) return null;

  // Build smart page numbers with ellipsis (e.g., 1 ... 4 5 6 ... 12)
  const getPageNumbers = (): Array<number | 'ellipsis'> => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }

    const pages: Array<number | 'ellipsis'> = [1];

    if (currentPage > 3) {
      pages.push('ellipsis');
    }

    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (currentPage < totalPages - 2) {
      pages.push('ellipsis');
    }

    pages.push(totalPages);
    return pages;
  };

  const pageNumbers = getPageNumbers();
  const displayStart = totalItems === 0 ? 0 : startIndex + 1;
  const displayEnd = Math.min(endIndex, totalItems);

  // Ensure current pageSize is included in options if custom default was passed
  const normalizedOptions = useMemo(() => {
    const set = new Set(pageSizeOptions);
    if (pageSize > 0) set.add(pageSize);
    return Array.from(set).sort((a, b) => a - b);
  }, [pageSizeOptions, pageSize]);

  return (
    <div
      className={`${
        compact ? 'px-3 py-2' : 'px-4 py-3'
      } border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600`}
    >
      {/* Left: Range counter & Page size selector */}
      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
        <span className="text-[11px] text-slate-600">
          Menampilkan{' '}
          <strong className="font-mono tabular-nums text-slate-900">
            {displayStart.toLocaleString()}–{displayEnd.toLocaleString()}
          </strong>{' '}
          dari{' '}
          <strong className="font-mono tabular-nums text-slate-900">
            {totalItems.toLocaleString()}
          </strong>{' '}
          {itemLabel}
        </span>

        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="text-slate-400">|</span>
          <label className="text-slate-500 whitespace-nowrap">Per halaman:</label>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Jumlah baris per halaman"
            className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-hidden focus:border-blue-500 cursor-pointer"
          >
            {normalizedOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
            <option value={0}>Semua</option>
          </select>
        </div>
      </div>

      {/* Right: Page navigation buttons */}
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(1)}
            aria-label="Halaman pertama"
            title="Halaman pertama"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            aria-label="Halaman sebelumnya"
            title="Halaman sebelumnya"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-1 mx-0.5">
            {pageNumbers.map((page, i) =>
              page === 'ellipsis' ? (
                <span
                  key={`ellipsis-${i}`}
                  className="px-1.5 text-slate-400 select-none font-mono"
                >
                  …
                </span>
              ) : (
                <button
                  key={page}
                  type="button"
                  onClick={() => onPageChange(page)}
                  aria-current={page === currentPage ? 'page' : undefined}
                  className={`min-w-[28px] h-7 px-2 rounded-lg text-[11px] font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                    page === currentPage
                      ? 'bg-slate-900 text-white border border-slate-900 shadow-2xs'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {page}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            aria-label="Halaman berikutnya"
            title="Halaman berikutnya"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(totalPages)}
            aria-label="Halaman terakhir"
            title="Halaman terakhir"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
