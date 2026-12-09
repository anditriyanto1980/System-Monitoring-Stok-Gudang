import React, { useState, useMemo } from 'react';
import {
  Product,
  ImportBatch,
  StockTransaction,
} from '../types/inventory';
import {
  recordSalesStockOutBatch,
  normalizeText,
  checkPotentialDuplicateBatch,
  deleteSingleImportBatch,
} from '../services/inventoryService';
import {
  parseExcelOrCsv,
  downloadSalesTemplate,
  ParsedRow,
} from '../utils/exportImport';
import { getTodayWIB, formatWIBDateDisplay, formatWIBDateTimeDisplay } from '../utils/dateUtils';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/NotificationToast';
import {
  UploadCloud,
  FileSpreadsheet,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Download,
  Calendar,
  History,
  Check,
  Trash2,
  CalendarX,
  Loader2,
  X,
  Eye,
  Edit3,
} from 'lucide-react';
import { BatchDetailModal } from '../components/BatchDetailModal';
import { BatchEditModal } from '../components/BatchEditModal';
import { TablePagination, usePagination } from '../components/TablePagination';

interface StokKeluarPenjualanViewProps {
  products: Product[];
  batches: ImportBatch[];
  transactions: StockTransaction[];
  onRefreshData: () => Promise<void>;
}

export const StokKeluarPenjualanView: React.FC<StokKeluarPenjualanViewProps> = ({
  products,
  batches,
  transactions,
  onRefreshData,
}) => {
  const { user, openLoginModal } = useAuth();
  const { showToast } = useToast();

  const [transactionDate, setTransactionDate] = useState<string>(getTodayWIB());
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [batchToDelete, setBatchToDelete] = useState<ImportBatch | null>(null);
  const [batchToEdit, setBatchToEdit] = useState<ImportBatch | null>(null);
  const [selectedBatchForDetail, setSelectedBatchForDetail] = useState<ImportBatch | null>(null);
  const [isDeletingBatch, setIsDeletingBatch] = useState<boolean>(false);
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);

  const handleCloseUploadModal = () => {
    if (isProcessing) return;
    setShowUploadModal(false);
    setFile(null);
    setParsedRows([]);
    setDuplicateWarning(null);
  };

  // General Sales Batches
  const generalBatches = useMemo(() => {
    return batches.filter((b) => b.platform === 'PENJUALAN_LAIN' || b.platform === 'PENJUALAN');
  }, [batches]);

  const batchesPagination = usePagination(generalBatches, 15);

  // Handle File Select
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    try {
      setFile(selectedFile);
      setDuplicateWarning(null);
      const rows = await parseExcelOrCsv(selectedFile);
      setParsedRows(rows);

      const potentialDupe = await checkPotentialDuplicateBatch(
        'PENJUALAN_LAIN',
        transactionDate,
        selectedFile.name
      );
      if (potentialDupe) {
        setDuplicateWarning(
          `Peringatan: File "${selectedFile.name}" sudah pernah di-upload untuk tanggal transaksi ${formatWIBDateDisplay(
            transactionDate
          )} (Batch ID: ${potentialDupe.id}). Harap periksa apakah file ini duplikat.`
        );
      }
    } catch (err: any) {
      showToast('error', 'Gagal Membaca File', err?.message || 'Format file tidak didukung.');
      setFile(null);
      setParsedRows([]);
    }
  };

  // Direct product lookup
  const productByName = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.normalizedName, p));
    return map;
  }, [products]);

  // Match and validate rows
  const analysis = useMemo(() => {
    let validCount = 0;
    let notFoundCount = 0;
    let formatErrorCount = 0;

    const notFoundNames = new Set<string>();
    const resolvedItems: {
      rowNumber: number;
      rawName: string;
      matchedProduct: Product | null;
      qty: number;
      orderId?: string;
      error?: string;
    }[] = [];

    const demandMap = new Map<string, number>();

    for (const r of parsedRows) {
      if (r.error || !r.rawName) {
        formatErrorCount++;
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName || '(Kosong)',
          matchedProduct: null,
          qty: r.qty,
          orderId: r.orderId,
          error: r.error || 'Nama barang kosong',
        });
        continue;
      }

      const norm = normalizeText(r.rawName);
      const matched = productByName.get(norm) || null;

      if (matched) {
        validCount++;
        demandMap.set(matched.id, (demandMap.get(matched.id) || 0) + r.qty);
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName,
          matchedProduct: matched,
          qty: r.qty,
          orderId: r.orderId,
        });
      } else {
        notFoundCount++;
        notFoundNames.add(r.rawName);
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName,
          matchedProduct: null,
          qty: r.qty,
          orderId: r.orderId,
          error: 'Barang tidak ditemukan di Master Barang.',
        });
      }
    }

    // Check stock deficits
    const stockIssues: {
      productId: string;
      productName: string;
      demanded: number;
      available: number;
      deficit: number;
    }[] = [];

    demandMap.forEach((demanded, pid) => {
      const prod = products.find((p) => p.id === pid);
      if (prod && prod.currentStock < demanded) {
        stockIssues.push({
          productId: pid,
          productName: prod.name,
          demanded,
          available: prod.currentStock,
          deficit: demanded - prod.currentStock,
        });
      }
    });

    const totalQty = resolvedItems
      .filter((it) => it.matchedProduct)
      .reduce((sum, it) => sum + it.qty, 0);

    return {
      resolvedItems,
      validCount,
      notFoundCount,
      formatErrorCount,
      notFoundNames: Array.from(notFoundNames),
      stockIssues,
      totalQty,
      canConfirm:
        parsedRows.length > 0 &&
        notFoundCount === 0 &&
        formatErrorCount === 0 &&
        stockIssues.length === 0,
    };
  }, [parsedRows, productByName, products]);

  const previewPagination = usePagination(analysis.resolvedItems, 20);

  // Execute Confirmation
  const handleConfirmImport = async () => {
    if (!analysis.canConfirm || !file) return;
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk mengimpor transaksi penjualan.');
      openLoginModal();
      return;
    }

    const itemsToProcess = analysis.resolvedItems.map((it) => ({
      productId: it.matchedProduct!.id,
      productName: it.matchedProduct!.name,
      qty: it.qty,
      orderId: it.orderId,
    }));

    try {
      setIsProcessing(true);
      const res = await recordSalesStockOutBatch(
        'PENJUALAN_LAIN',
        transactionDate,
        itemsToProcess,
        file.name,
        user?.email || 'Staf Gudang'
      );

      showToast(
        'success',
        'Import Penjualan Selesai',
        `Batch ${res.batchId} diproses: -${res.totalQty} unit stok gudang telah dikurangkan.`
      );

      setFile(null);
      setParsedRows([]);
      setDuplicateWarning(null);
      setShowUploadModal(false);
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Memproses File', err?.message || 'Terjadi kesalahan.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmDeleteBatch = async () => {
    if (!batchToDelete) return;
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google.');
      openLoginModal();
      return;
    }

    try {
      setIsDeletingBatch(true);
      const restored = await deleteSingleImportBatch(batchToDelete.id);
      await onRefreshData();
      showToast(
        'success',
        'Batch Berhasil Dihapus & Stok Dikembalikan',
        `Batch ${batchToDelete.id} (${batchToDelete.fileName}) berhasil dibatalkan. Stok sebesar ${restored.toLocaleString()} unit telah dikembalikan ke saldo gudang.`
      );
      setBatchToDelete(null);
    } catch (err: any) {
      showToast('error', 'Gagal Menghapus Batch', err?.message || 'Terjadi kesalahan.');
    } finally {
      setIsDeletingBatch(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Top Header */}
      <div className="bg-white px-5 py-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Stok Keluar Penjualan (Upload File)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pencatatan massal stok keluar penjualan umum dari file Excel (.xlsx) atau CSV (kolom Nama Barang &amp; Qty).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 tabular-nums mr-1">
            <span>
              <strong className="font-semibold text-slate-800">{generalBatches.length}</strong> batch import
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-semibold text-rose-700">
                {generalBatches.reduce((sum, b) => sum + b.totalQty, 0).toLocaleString()}
              </strong>{' '}
              unit keluar
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Upload Penjualan Umum</span>
          </button>
        </div>
      </div>

      {/* Full-Width History */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">Riwayat Upload Penjualan Umum</h3>
              <p className="text-[11px] text-slate-500">
                Klik Batch ID atau tombol aksi untuk melihat detail, mengedit, atau membatalkan batch
              </p>
            </div>
          </div>
          <span className="text-xs text-slate-500 font-medium tabular-nums">
            Total {generalBatches.length} batch import
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">Batch ID</th>
                <th className="py-3 px-3 whitespace-nowrap">Tanggal Transaksi</th>
                <th className="py-3 px-3 whitespace-nowrap">Waktu Import</th>
                <th className="py-3 px-4 min-w-[180px]">Nama File</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">Jumlah Baris</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Total Qty Dipotong</th>
                <th className="py-3 px-3 whitespace-nowrap">Pengguna</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {generalBatches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Belum ada riwayat import penjualan umum.
                  </td>
                </tr>
              ) : (
                batchesPagination.paginatedItems.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedBatchForDetail(b)}
                        className="group inline-flex items-center gap-1.5 font-mono font-bold text-blue-600 hover:text-blue-800 hover:underline text-left cursor-pointer transition-colors"
                        title="Klik untuk melihat rincian seluruh data yang di-upload"
                      >
                        <Eye className="w-3.5 h-3.5 text-blue-500 group-hover:text-blue-700 shrink-0" />
                        <span>{b.id}</span>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] whitespace-nowrap">
                      {formatWIBDateDisplay(b.transactionDate)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 font-mono tabular-nums text-[11px] whitespace-nowrap">
                      {formatWIBDateTimeDisplay(b.importedAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-800 max-w-[240px] truncate" title={b.fileName}>
                      {b.fileName}
                    </td>
                    <td className="py-2.5 px-3 text-center text-slate-600 font-mono tabular-nums whitespace-nowrap">
                      {b.itemCount} item
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-rose-600 whitespace-nowrap">
                      -{b.totalQty.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 max-w-[160px] truncate" title={b.createdBy}>
                      {b.createdBy}
                    </td>
                    <td className="py-2.5 px-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedBatchForDetail(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                          title="Lihat rincian data dan cek ulang pesanan"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>Lihat</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBatchToEdit(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer"
                          title="Edit tanggal transaksi, nama file, atau item penjualan dalam batch ini"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-amber-600" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBatchToDelete(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="Hapus batch ini dan kembalikan stok (Rollback)"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                          <span>Hapus</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          currentPage={batchesPagination.currentPage}
          totalPages={batchesPagination.totalPages}
          totalItems={batchesPagination.totalItems}
          pageSize={batchesPagination.pageSize}
          startIndex={batchesPagination.startIndex}
          endIndex={batchesPagination.endIndex}
          onPageChange={batchesPagination.setCurrentPage}
          onPageSizeChange={batchesPagination.setPageSize}
          itemLabel="batch"
        />
      </div>

      {/* Confirmation Modal: Delete Single Batch */}
      {batchToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            <div className="p-5 bg-rose-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Trash2 className="w-5 h-5 text-rose-200" />
                <h3 className="text-base font-bold">Hapus Batch Penjualan Ini?</h3>
              </div>
              <button
                onClick={() => setBatchToDelete(null)}
                disabled={isDeletingBatch}
                className="p-1 rounded-lg text-rose-200 hover:text-white hover:bg-rose-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-600">
              <div className="p-3.5 bg-rose-50 rounded-xl border border-rose-200 text-rose-900 space-y-2">
                <p className="font-bold text-sm text-rose-800">
                  Rollback Stok Fisik Gudang
                </p>
                <ul className="list-disc list-inside space-y-1 text-xs">
                  <li>
                    ID Batch: <strong className="font-mono">{batchToDelete.id}</strong>
                  </li>
                  <li>
                    Nama File: <strong>{batchToDelete.fileName}</strong>
                  </li>
                  <li>
                    Tanggal Transaksi: <strong>{formatWIBDateDisplay(batchToDelete.transactionDate)}</strong>
                  </li>
                  <li>
                    Stok yang dikembalikan:{' '}
                    <strong className="text-emerald-700">+{batchToDelete.totalQty.toLocaleString()} Unit</strong>
                  </li>
                </ul>
              </div>

              <p className="text-[11px] text-slate-500 leading-normal">
                Batch dan seluruh transaksi terkait penjualan ini akan dihapus dari sistem. Saldo barang akan bertambah kembali sehingga Anda dapat meng-upload ulang file tersebut.
              </p>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isDeletingBatch}
                  onClick={() => setBatchToDelete(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingBatch}
                  onClick={handleConfirmDeleteBatch}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isDeletingBatch ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Ya, Hapus & Rollback Stok</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal: Inspect and check batch items */}
      {selectedBatchForDetail && (
        <BatchDetailModal
          batch={selectedBatchForDetail}
          allTransactions={transactions}
          products={products}
          onClose={() => setSelectedBatchForDetail(null)}
          onEditBatch={(b) => {
            setSelectedBatchForDetail(null);
            setBatchToEdit(b);
          }}
          onDeleteBatch={(b) => {
            setSelectedBatchForDetail(null);
            setBatchToDelete(b);
          }}
        />
      )}

      {/* Edit Modal: Edit batch date, fileName, and item details */}
      {batchToEdit && (
        <BatchEditModal
          batch={batchToEdit}
          allTransactions={transactions}
          products={products}
          onClose={() => setBatchToEdit(null)}
          onSaved={onRefreshData}
        />
      )}
      {/* Pop-Up Modal: Upload File Penjualan Umum */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 bg-slate-50/70">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <UploadCloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Upload File Penjualan Umum</h3>
                  <p className="text-[11px] text-slate-500">
                    Format kolom minimal: <strong>Nama Barang</strong> dan <strong>Qty</strong>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto text-xs">
                <span className="text-[11px] text-slate-500 hidden sm:inline">Template:</span>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Umum', 'xlsx')}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>.XLSX</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Umum', 'csv')}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>.CSV</span>
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleCloseUploadModal}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer ml-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch text-xs">
                <div className="lg:col-span-4 flex flex-col justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Tanggal Transaksi Penjualan <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={transactionDate}
                      onChange={(e) => setTransactionDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-hidden focus:border-blue-500 text-slate-800 font-mono"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-2">
                    Stok gudang akan terpotong sesuai tanggal transaksi ini.
                  </p>
                </div>

                <div className="lg:col-span-8">
                  <input
                    type="file"
                    id="generalSalesFileInput"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <label
                    htmlFor="generalSalesFileInput"
                    className="h-full min-h-[104px] border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/50 hover:bg-blue-50/30 rounded-xl px-5 py-4 cursor-pointer flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center shrink-0">
                        <FileSpreadsheet className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 text-center sm:text-left">
                        <p className="text-xs font-bold text-slate-800 truncate">
                          {file ? file.name : 'Pilih File Penjualan Excel / CSV'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {file
                            ? `${(file.size / 1024).toFixed(1)} KB · Klik untuk mengganti file`
                            : 'Klik area ini untuk memilih file laporan penjualan (.xlsx, .xls, .csv)'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold text-xs shrink-0 whitespace-nowrap">
                      {file ? 'Ganti File' : 'Pilih File'}
                    </span>
                  </label>
                </div>
              </div>

              {duplicateWarning && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] font-medium leading-relaxed">{duplicateWarning}</p>
                </div>
              )}

              {parsedRows.length > 0 && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                        Preview &amp; Validasi Persediaan
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Pencocokan master barang &amp; validasi pencegahan stok minus
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                      <span className="text-slate-600">
                        Total: <strong className="text-slate-900">{parsedRows.length} baris</strong>
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-semibold">{analysis.validCount} valid</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={analysis.notFoundCount > 0 ? 'text-rose-600 font-bold' : 'text-slate-500'}>
                        {analysis.notFoundCount} tidak ditemukan
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={analysis.stockIssues.length > 0 ? 'text-rose-600 font-bold' : 'text-slate-500'}>
                        {analysis.stockIssues.length} stok kurang
                      </span>
                    </div>
                  </div>

                  {analysis.notFoundNames.length > 0 && (
                    <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Barang Tidak Ditemukan di Master:</span>
                      </p>
                      <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                        {analysis.notFoundNames.map((n, i) => (
                          <li key={i}>&ldquo;{n}&rdquo; belum terdaftar. Daftarkan di Master Barang terlebih dahulu.</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {analysis.stockIssues.length > 0 && (
                    <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-xs space-y-1.5">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Kuantitas Melebihi Stok Gudang:</span>
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-[11px]">
                        {analysis.stockIssues.map((issue) => (
                          <div
                            key={issue.productId}
                            className="flex justify-between items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-rose-200"
                          >
                            <span className="font-medium text-slate-800 truncate">{issue.productName}</span>
                            <span className="font-bold font-mono tabular-nums text-rose-700 shrink-0">
                              Tersedia {issue.available} / Diminta {issue.demanded}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="max-h-64 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 sticky top-0 text-slate-600 font-semibold uppercase tracking-wider text-[11px] border-b border-slate-200">
                          <tr>
                            <th className="py-2.5 px-3 w-16">Baris</th>
                            <th className="py-2.5 px-4">Nama Barang File</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                            <th className="py-2.5 px-4 text-center whitespace-nowrap">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewPagination.paginatedItems.map((it, idx) => (
                            <tr key={previewPagination.startIndex + idx} className="hover:bg-slate-50">
                              <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px] tabular-nums">
                                {it.rowNumber}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-slate-800">{it.rawName}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                                {it.qty.toLocaleString()}
                              </td>
                              <td className="py-2.5 px-4 text-center whitespace-nowrap">
                                {it.error ? (
                                  <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md">
                                    {it.error}
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                                    Valid
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <TablePagination
                      currentPage={previewPagination.currentPage}
                      totalPages={previewPagination.totalPages}
                      totalItems={previewPagination.totalItems}
                      pageSize={previewPagination.pageSize}
                      startIndex={previewPagination.startIndex}
                      endIndex={previewPagination.endIndex}
                      onPageChange={previewPagination.setCurrentPage}
                      onPageSizeChange={previewPagination.setPageSize}
                      itemLabel="baris"
                      compact
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-600 tabular-nums">
                {parsedRows.length > 0 ? (
                  <>
                    Total Kuantitas Keluar:{' '}
                    <strong className="text-slate-900 font-bold font-mono text-sm">
                      {analysis.totalQty.toLocaleString()} Unit
                    </strong>
                  </>
                ) : (
                  <span>Pilih file .xlsx atau .csv untuk memulai validasi stok</span>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={handleCloseUploadModal}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!analysis.canConfirm || isProcessing}
                  onClick={handleConfirmImport}
                  className="px-5 py-2 rounded-xl font-bold text-xs text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isProcessing ? 'Memproses Pengurangan...' : 'Konfirmasi Import Penjualan'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
