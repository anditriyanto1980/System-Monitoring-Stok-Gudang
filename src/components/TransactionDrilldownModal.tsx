import React, { useState, useMemo } from 'react';
import { StockTransaction, Product, ImportBatch } from '../types/inventory';
import { NavTab } from './Sidebar';
import { formatWIBDateDisplay, formatWIBDateTimeDisplay } from '../utils/dateUtils';
import { exportToExcel } from '../utils/exportImport';
import {
  X,
  ArrowUpRight,
  Download,
  Search,
  Eye,
  FileText,
  Package,
  Calendar,
  ExternalLink,
  SlidersHorizontal,
} from 'lucide-react';
import { TablePagination, usePagination } from './TablePagination';

export type ReportDrilldownCategory =
  | 'MASUK'
  | 'SHOPEE'
  | 'TIKTOK'
  | 'PENJUALAN_LAIN'
  | 'NON_PENJUALAN'
  | 'PENYESUAIAN';

export interface DrilldownCategoryMeta {
  label: string;
  shortLabel: string;
  targetTab: NavTab;
  menuLabel: string;
  accentText: string;
  signPrefix: '+' | '-' | '';
  detailFilterValue: string;
}

export const DRILLDOWN_CATEGORY_META: Record<ReportDrilldownCategory, DrilldownCategoryMeta> = {
  MASUK: {
    label: 'Stok Masuk & Retur',
    shortLabel: 'Masuk',
    targetTab: 'stok-masuk',
    menuLabel: 'Buka Menu Stok Masuk',
    accentText: 'text-emerald-700',
    signPrefix: '+',
    detailFilterValue: 'MASUK',
  },
  SHOPEE: {
    label: 'Penjualan Shopee',
    shortLabel: 'Shopee',
    targetTab: 'keluar-marketplace',
    menuLabel: 'Buka Menu Marketplace',
    accentText: 'text-orange-700',
    signPrefix: '-',
    detailFilterValue: 'SHOPEE',
  },
  TIKTOK: {
    label: 'Penjualan TikTok Shop',
    shortLabel: 'TikTok Shop',
    targetTab: 'keluar-marketplace',
    menuLabel: 'Buka Menu Marketplace',
    accentText: 'text-slate-900',
    signPrefix: '-',
    detailFilterValue: 'TIKTOK',
  },
  PENJUALAN_LAIN: {
    label: 'Penjualan Lainnya',
    shortLabel: 'Penjualan Lainnya',
    targetTab: 'keluar-penjualan',
    menuLabel: 'Buka Menu Penjualan Umum',
    accentText: 'text-blue-700',
    signPrefix: '-',
    detailFilterValue: 'PENJUALAN_LAIN',
  },
  NON_PENJUALAN: {
    label: 'Stok Keluar Non-Penjualan',
    shortLabel: 'Non-Penjualan',
    targetTab: 'keluar-non-penjualan',
    menuLabel: 'Buka Menu Non-Penjualan',
    accentText: 'text-purple-700',
    signPrefix: '-',
    detailFilterValue: 'NON_PENJUALAN',
  },
  PENYESUAIAN: {
    label: 'Penyesuaian & Stok Opname',
    shortLabel: 'Penyesuaian',
    targetTab: 'stok-opname',
    menuLabel: 'Buka Menu Stok Opname',
    accentText: 'text-amber-700',
    signPrefix: '',
    detailFilterValue: 'ALL',
  },
};

export function matchesDrilldownCategory(
  tx: StockTransaction,
  category: ReportDrilldownCategory
): boolean {
  switch (category) {
    case 'MASUK':
      return tx.type === 'SALDO_AWAL' || tx.type === 'MASUK' || tx.type === 'RETUR';
    case 'SHOPEE':
      return tx.type === 'KELUAR_SHOPEE';
    case 'TIKTOK':
      return tx.type === 'KELUAR_TIKTOK';
    case 'PENJUALAN_LAIN':
      return tx.type === 'KELUAR_PENJUALAN';
    case 'NON_PENJUALAN':
      return tx.type === 'KELUAR_NON_PENJUALAN';
    case 'PENYESUAIAN':
      return tx.type === 'PENYESUAIAN_OPNAME';
    default:
      return false;
  }
}

interface TransactionDrilldownModalProps {
  category: ReportDrilldownCategory;
  product: Product | null; // null means Grand Total across filtered products
  displayValue: number; // exact summary figure from table cell
  dateRange: { startDate: string; endDate: string; label?: string };
  transactions: StockTransaction[];
  batches: ImportBatch[];
  onClose: () => void;
  onNavigateTab?: (tab: NavTab) => void;
  onInspectBatch?: (batch: ImportBatch) => void;
  onOpenInAuditTab?: (productName: string | null, filterCode: string) => void;
}

export const TransactionDrilldownModal: React.FC<TransactionDrilldownModalProps> = ({
  category,
  product,
  displayValue,
  dateRange,
  transactions,
  batches,
  onClose,
  onNavigateTab,
  onInspectBatch,
  onOpenInAuditTab,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const meta = DRILLDOWN_CATEGORY_META[category];

  // Sort transactions newest first
  const sortedTransactions = useMemo(() => {
    return [...transactions].sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [transactions]);

  // Filter transactions inside modal
  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedTransactions;
    return sortedTransactions.filter((tx) => {
      return (
        tx.productName.toLowerCase().includes(q) ||
        (tx.referenceNo || '').toLowerCase().includes(q) ||
        (tx.consignmentNo || '').toLowerCase().includes(q) ||
        (tx.notes || '').toLowerCase().includes(q) ||
        (tx.createdBy || '').toLowerCase().includes(q) ||
        (tx.source || '').toLowerCase().includes(q)
      );
    });
  }, [sortedTransactions, searchQuery]);

  const drilldownPagination = usePagination(filteredTransactions, 20);

  // Compute meaningful breakdown for executive presentation
  const summaryStats = useMemo(() => {
    const uniqueDocs = new Set(
      sortedTransactions.map((tx) => tx.referenceNo || tx.batchId || tx.id)
    ).size;
    const uniqueProducts = new Set(sortedTransactions.map((tx) => tx.productId)).size;

    // Breakdown by reason/note/source for presentation context
    const reasonMap = new Map<string, { count: number; qty: number }>();
    sortedTransactions.forEach((tx) => {
      let key = tx.source || tx.type;
      if (category === 'NON_PENJUALAN') {
        const cleanNote = (tx.notes || '').trim();
        key = cleanNote || (tx.referenceNo ? `Ref ${tx.referenceNo}` : 'Tanpa keterangan');
      } else if (category === 'MASUK') {
        key =
          tx.type === 'RETUR'
            ? 'Retur Konsumen'
            : tx.type === 'SALDO_AWAL'
            ? 'Saldo Awal'
            : 'Penerimaan Reguler';
      } else if (category === 'PENYESUAIAN') {
        key = tx.source === 'EDIT_MASTER' ? 'Edit Manual Master' : 'Stok Opname';
      } else if (tx.batchId) {
        key = tx.batchId;
      }

      const prev = reasonMap.get(key) || { count: 0, qty: 0 };
      reasonMap.set(key, { count: prev.count + 1, qty: prev.qty + tx.qty });
    });

    const topBreakdown = Array.from(reasonMap.entries())
      .map(([label, stats]) => ({ label, ...stats }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 4);

    return {
      uniqueDocs,
      uniqueProducts,
      topBreakdown,
    };
  }, [sortedTransactions, category]);

  const formattedHeadlineValue = (() => {
    if (category === 'PENYESUAIAN') {
      return displayValue > 0 ? `+${displayValue.toLocaleString()}` : displayValue.toLocaleString();
    }
    return `${meta.signPrefix}${Math.abs(displayValue).toLocaleString()}`;
  })();

  const handleExportExcel = () => {
    const exportRows = filteredTransactions.map((tx, idx) => ({
      No: idx + 1,
      Tanggal: formatWIBDateDisplay(tx.date),
      'Nama Barang': tx.productName,
      'Jenis Transaksi': tx.type,
      'Sumber': tx.source,
      'No. SO / Referensi': tx.referenceNo || '-',
      'No. Consignment': tx.consignmentNo || '-',
      Qty: tx.direction === 'OUT' ? -tx.qty : tx.qty,
      'Saldo Sesudah': tx.balanceAfter,
      'Keterangan / Alasan': tx.notes || '-',
      'Dicatat Oleh': tx.createdBy || '-',
      'Waktu Catat': formatWIBDateTimeDisplay(tx.createdAt),
    }));

    const safeTarget = product
      ? product.name.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 28)
      : 'Total_Gudang';
    exportToExcel(
      exportRows,
      meta.shortLabel,
      `Detail_${meta.shortLabel.replace(/\s+/g, '_')}_${safeTarget}_${dateRange.startDate}`
    );
  };

  const handleOpenBatch = (tx: StockTransaction) => {
    if (!tx.batchId || !onInspectBatch) return;
    const found = batches.find((b) => b.id === tx.batchId);
    if (found) {
      onInspectBatch(found);
    } else {
      onInspectBatch({
        id: tx.batchId,
        platform: (tx.source === 'TIKTOK'
          ? 'TIKTOK'
          : tx.source === 'SHOPEE'
          ? 'SHOPEE'
          : 'PENJUALAN_LAIN') as ImportBatch['platform'],
        transactionDate: tx.date,
        importedAt: tx.createdAt || tx.date,
        itemCount: 1,
        totalQty: tx.qty,
        status: 'SUCCESS',
        fileName: tx.batchId,
        createdBy: tx.createdBy,
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/55 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-5xl w-full max-h-[88vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-3 bg-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              <span className={`font-semibold ${meta.accentText}`}>{meta.label}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatWIBDateDisplay(dateRange.startDate)} – {formatWIBDateDisplay(dateRange.endDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{sortedTransactions.length} transaksi</span>
            </div>
            <h3 className="text-lg font-bold text-slate-900 mt-1 truncate" title={product?.name || 'Seluruh Barang (Total Gudang)'}>
              {product ? product.name : 'Seluruh Barang (Total Gudang)'}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab(meta.targetTab);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{meta.menuLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              aria-label="Tutup jendela rincian"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Executive Metric Strip (Flat Surface, Hairline Dividers) */}
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
          <div className="px-6 py-3.5">
            <p className="text-[11px] font-medium text-slate-500">Total Qty Periode Ini</p>
            <p className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${meta.accentText}`}>
              {formattedHeadlineValue}{' '}
              <span className="text-xs font-sans font-medium text-slate-500">unit</span>
            </p>
          </div>

          <div className="px-6 py-3.5">
            <p className="text-[11px] font-medium text-slate-500">Jumlah Catatan / Dokumen</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {sortedTransactions.length}{' '}
              <span className="text-xs font-sans font-normal text-slate-500">
                baris · {summaryStats.uniqueDocs} ref
              </span>
            </p>
          </div>

          <div className="px-6 py-3.5">
            {product ? (
              <>
                <p className="text-[11px] font-medium text-slate-500">Stok Fisik Saat Ini</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {product.currentStock.toLocaleString()}{' '}
                  <span className="text-xs font-sans font-normal text-slate-500">unit</span>
                </p>
              </>
            ) : (
              <>
                <p className="text-[11px] font-medium text-slate-500">Produk Terdampak</p>
                <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {summaryStats.uniqueProducts}{' '}
                  <span className="text-xs font-sans font-normal text-slate-500">SKU</span>
                </p>
              </>
            )}
          </div>

          <div className="px-6 py-3.5">
            <p className="text-[11px] font-medium text-slate-500">
              {category === 'NON_PENJUALAN' ? 'Ringkasan Keperluan' : 'Sumber Utama'}
            </p>
            {summaryStats.topBreakdown.length > 0 ? (
              <div className="mt-1 space-y-0.5">
                {summaryStats.topBreakdown.slice(0, 2).map((b, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-700 font-medium truncate" title={b.label}>
                      {b.label}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                      {b.qty.toLocaleString()}
                    </span>
                  </div>
                ))}
                {summaryStats.topBreakdown.length > 2 && (
                  <p className="text-[10px] text-slate-400">
                    +{summaryStats.topBreakdown.length - 2} kategori lain
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-400 mt-1">-</p>
            )}
          </div>
        </div>

        {/* Toolbar */}
        <div className="px-6 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari no. SO, referensi, keterangan, atau petugas..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-hidden focus:border-slate-400 text-slate-800"
            />
          </div>

          <div className="flex items-center gap-2">
            {onOpenInAuditTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInAuditTab(product ? product.name : null, meta.detailFilterValue);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                <span>Filter di Tab Audit</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredTransactions.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>Unduh Excel</span>
            </button>
          </div>
        </div>

        {/* Detailed Presentation Table */}
        <div className="flex-1 overflow-auto bg-white">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-4 w-10 text-center">No</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                {!product && <th className="py-2.5 px-3 min-w-[200px]">Nama Barang</th>}
                <th className="py-2.5 px-3 whitespace-nowrap">No. SO / Referensi</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Qty</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Saldo Sesudah</th>
                <th className="py-2.5 px-4 min-w-[220px]">Keterangan / Alasan</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Dicatat Oleh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={product ? 7 : 8} className="py-12 text-center text-slate-400">
                    <FileText className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Tidak ada rincian transaksi yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                drilldownPagination.paginatedItems.map((tx, idx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/80 transition-colors align-top">
                    <td className="py-3 px-4 text-center font-mono text-[11px] text-slate-400 tabular-nums">
                      {drilldownPagination.startIndex + idx + 1}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                        {formatWIBDateDisplay(tx.date)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5">
                        {tx.createdAt ? formatWIBDateTimeDisplay(tx.createdAt).split(',')[1]?.trim() || '' : ''}
                      </div>
                    </td>
                    {!product && (
                      <td className="py-3 px-3 font-semibold text-slate-900">
                        {tx.productName}
                      </td>
                    )}
                    <td className="py-3 px-3 whitespace-nowrap">
                      {tx.batchId && onInspectBatch ? (
                        <button
                          type="button"
                          onClick={() => handleOpenBatch(tx)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
                          title="Klik untuk membuka rincian seluruh file upload batch ini"
                        >
                          <Eye className="w-3 h-3 shrink-0" />
                          <span>{tx.referenceNo || tx.batchId}</span>
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] font-semibold text-slate-800">
                          {tx.referenceNo || '-'}
                        </span>
                      )}
                      {tx.consignmentNo && (
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          Consign: {tx.consignmentNo}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {tx.type === 'RETUR'
                          ? 'Retur Konsumen'
                          : tx.source || tx.type}
                      </div>
                    </td>
                    <td className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${meta.accentText}`}>
                      {tx.direction === 'OUT'
                        ? `-${tx.qty.toLocaleString()}`
                        : tx.direction === 'IN'
                        ? `+${tx.qty.toLocaleString()}`
                        : tx.qty.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                      {tx.balanceAfter.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-slate-700 leading-relaxed">
                      {tx.notes ? (
                        <span className="text-xs text-slate-800">{tx.notes}</span>
                      ) : (
                        <span className="text-slate-400 italic">Tidak ada catatan</span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-[11px] font-medium text-slate-700 max-w-[160px] truncate" title={tx.createdBy}>
                        {tx.createdBy || '-'}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <TablePagination
          currentPage={drilldownPagination.currentPage}
          totalPages={drilldownPagination.totalPages}
          totalItems={drilldownPagination.totalItems}
          pageSize={drilldownPagination.pageSize}
          startIndex={drilldownPagination.startIndex}
          endIndex={drilldownPagination.endIndex}
          onPageChange={drilldownPagination.setCurrentPage}
          onPageSizeChange={drilldownPagination.setPageSize}
          itemLabel="transaksi"
          compact
        />

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="text-slate-500 flex items-center gap-2 flex-wrap">
            <span>
              Menampilkan <strong className="text-slate-800 tabular-nums">{filteredTransactions.length}</strong> dari{' '}
              <strong className="text-slate-800 tabular-nums">{sortedTransactions.length}</strong> transaksi
            </span>
            {product && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px]">ID: {product.id}</span>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab(meta.targetTab);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Kelola di {meta.menuLabel.replace('Buka ', '')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
