import React, { useState, useMemo } from 'react';
import {
  Product,
  ProductMapping,
  ImportBatch,
  StockTransaction,
} from '../types/inventory';
import {
  recordSalesStockOutBatch,
  saveProductMapping,
  normalizeText,
  checkPotentialDuplicateBatch,
  deleteMarketplaceDailyReportByDate,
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
  ShoppingBag,
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Download,
  Calendar,
  History,
  Link,
  Save,
  Check,
  RefreshCw,
  Trash2,
  CalendarX,
  RotateCcw,
  Loader2,
  X,
  Eye,
  Edit3,
} from 'lucide-react';
import { BatchDetailModal } from '../components/BatchDetailModal';
import { BatchEditModal } from '../components/BatchEditModal';
import { TablePagination, usePagination } from '../components/TablePagination';

interface StokKeluarMarketplaceViewProps {
  products: Product[];
  mappings: ProductMapping[];
  batches: ImportBatch[];
  transactions: StockTransaction[];
  onRefreshData: () => Promise<void>;
}

export const StokKeluarMarketplaceView: React.FC<StokKeluarMarketplaceViewProps> = ({
  products,
  mappings,
  batches,
  transactions,
  onRefreshData,
}) => {
  const { user, openLoginModal } = useAuth();
  const { showToast } = useToast();

  const [platform, setPlatform] = useState<'SHOPEE' | 'TIKTOK'>('SHOPEE');
  const [transactionDate, setTransactionDate] = useState<string>(getTodayWIB());
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // Quick inline mapping state for unmatched products: { [rawName]: targetProductId }
  const [inlineMappings, setInlineMappings] = useState<Record<string, string>>({});

  // Delete Daily Report States
  const [deleteDate, setDeleteDate] = useState<string>(getTodayWIB());
  const [deletePlatformFilter, setDeletePlatformFilter] = useState<'ALL' | 'SHOPEE' | 'TIKTOK'>('ALL');
  const [isDeletingReport, setIsDeletingReport] = useState<boolean>(false);
  const [showRollbackModal, setShowRollbackModal] = useState<boolean>(false);
  const [confirmRollbackStep, setConfirmRollbackStep] = useState<boolean>(false);
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);
  const [batchToDelete, setBatchToDelete] = useState<ImportBatch | null>(null);
  const [batchToEdit, setBatchToEdit] = useState<ImportBatch | null>(null);
  const [selectedBatchForDetail, setSelectedBatchForDetail] = useState<ImportBatch | null>(null);

  const handleCloseUploadModal = () => {
    if (isProcessing) return;
    setShowUploadModal(false);
    setFile(null);
    setParsedRows([]);
    setDuplicateWarning(null);
    setInlineMappings({});
  };

  // Active platform batches
  const platformBatches = useMemo(() => {
    return batches.filter((b) => b.platform === platform);
  }, [batches, platform]);

  const batchesPagination = usePagination(platformBatches, 15);

  // Handle File Select
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    try {
      setFile(selectedFile);
      setDuplicateWarning(null);
      const rows = await parseExcelOrCsv(selectedFile);
      setParsedRows(rows);

      // Check duplicate batch upload warning
      const potentialDupe = await checkPotentialDuplicateBatch(
        platform,
        transactionDate,
        selectedFile.name
      );
      if (potentialDupe) {
        setDuplicateWarning(
          `Peringatan: File "${selectedFile.name}" sudah pernah di-upload untuk platform ${platform} pada tanggal transaksi ${formatWIBDateDisplay(
            transactionDate
          )} (Batch ID: ${potentialDupe.id}). Harap pastikan ini bukan file pesanan yang sama.`
        );
      }
    } catch (err: any) {
      showToast('error', 'Gagal Membaca File', err?.message || 'Format file tidak didukung.');
      setFile(null);
      setParsedRows([]);
    }
  };

  // Build product lookup maps
  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  // Direct product map by normalized name
  const productByName = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.normalizedName, p));
    return map;
  }, [products]);

  // Alias mapping for current platform
  const aliasMap = useMemo(() => {
    const map = new Map<string, ProductMapping>();
    mappings
      .filter((m) => m.marketplace === platform)
      .forEach((m) => map.set(m.normalizedRawName, m));
    return map;
  }, [mappings, platform]);

  // Evaluate matching and validation for every parsed row
  const analysis = useMemo(() => {
    let validRowsCount = 0;
    let unmatchedRowsCount = 0;
    let errorRowsCount = 0;

    const unmatchedDistinctNames = new Set<string>();
    const resolvedItems: {
      rowNumber: number;
      rawName: string;
      matchedProduct: Product | null;
      qty: number;
      orderId?: string;
      error?: string;
    }[] = [];

    // Aggregated demand per matched productId
    const demandPerProduct = new Map<string, number>();

    for (const r of parsedRows) {
      if (r.error || !r.rawName) {
        errorRowsCount++;
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName || '(Kosong)',
          matchedProduct: null,
          qty: r.qty,
          orderId: r.orderId,
          error: r.error || 'Nama produk kosong',
        });
        continue;
      }

      const norm = normalizeText(r.rawName);
      let matchedProd: Product | null = null;

      // 1. Direct match with master product name
      if (productByName.has(norm)) {
        matchedProd = productByName.get(norm)!;
      }
      // 2. Check saved alias mappings
      else if (aliasMap.has(norm)) {
        const targetId = aliasMap.get(norm)!.targetProductId;
        matchedProd = products.find((p) => p.id === targetId) || null;
      }
      // 3. Check temporary inline mapping selected in the UI
      else if (inlineMappings[r.rawName]) {
        const targetId = inlineMappings[r.rawName];
        matchedProd = products.find((p) => p.id === targetId) || null;
      }

      if (matchedProd) {
        validRowsCount++;
        demandPerProduct.set(
          matchedProd.id,
          (demandPerProduct.get(matchedProd.id) || 0) + r.qty
        );
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName,
          matchedProduct: matchedProd,
          qty: r.qty,
          orderId: r.orderId,
        });
      } else {
        unmatchedRowsCount++;
        unmatchedDistinctNames.add(r.rawName);
        resolvedItems.push({
          rowNumber: r.rowNumber,
          rawName: r.rawName,
          matchedProduct: null,
          qty: r.qty,
          orderId: r.orderId,
          error: 'Nama produk belum cocok dengan master barang / alias.',
        });
      }
    }

    // Check stock sufficiency for all demanded products
    const stockIssues: {
      productId: string;
      productName: string;
      demandedQty: number;
      availableStock: number;
      deficit: number;
    }[] = [];

    demandPerProduct.forEach((demanded, pid) => {
      const prod = products.find((p) => p.id === pid);
      if (prod && prod.currentStock < demanded) {
        stockIssues.push({
          productId: pid,
          productName: prod.name,
          demandedQty: demanded,
          availableStock: prod.currentStock,
          deficit: demanded - prod.currentStock,
        });
      }
    });

    const totalQty = resolvedItems
      .filter((it) => it.matchedProduct)
      .reduce((sum, it) => sum + it.qty, 0);

    return {
      resolvedItems,
      validRowsCount,
      unmatchedRowsCount,
      errorRowsCount,
      unmatchedDistinctNames: Array.from(unmatchedDistinctNames),
      demandPerProduct,
      stockIssues,
      totalQty,
      canConfirm:
        parsedRows.length > 0 &&
        unmatchedRowsCount === 0 &&
        errorRowsCount === 0 &&
        stockIssues.length === 0,
    };
  }, [parsedRows, productByName, aliasMap, inlineMappings, products]);

  const previewPagination = usePagination(analysis.resolvedItems, 20);

  // Handle saving an inline alias mapping permanently
  const handleSaveInlineMapping = async (rawName: string, targetProductId: string) => {
    if (!targetProductId) return;
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk menyimpan pemetaan.');
      openLoginModal();
      return;
    }
    const targetProd = products.find((p) => p.id === targetProductId);
    if (!targetProd) return;

    try {
      await saveProductMapping(platform, rawName, targetProd.id, targetProd.name);
      // update state
      setInlineMappings((prev) => ({ ...prev, [rawName]: targetProductId }));
      await onRefreshData();
      showToast(
        'success',
        'Pemetaan Tersimpan',
        `"${rawName}" berhasil dipetakan ke "${targetProd.name}".`
      );
    } catch (err: any) {
      showToast('error', 'Gagal Menyimpan Pemetaan', err?.message);
    }
  };

  // Confirm Import
  const handleConfirmImport = async () => {
    if (!analysis.canConfirm || !file) return;
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk mengonfirmasi pemotongan stok.');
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
        platform,
        transactionDate,
        itemsToProcess,
        file.name,
        user?.email || 'Staf Gudang'
      );

      showToast(
        'success',
        'Import Berhasil Disimpan',
        `Batch ${res.batchId} diproses: -${res.totalQty} unit persediaan gudang berhasil dipotong.`
      );

      // Reset and close modal
      setFile(null);
      setParsedRows([]);
      setDuplicateWarning(null);
      setInlineMappings({});
      setShowUploadModal(false);
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Memproses Import', err?.message || 'Terjadi kesalahan sistem.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Batches matching the selected delete date and delete platform filter
  const batchesOnDeleteDate = useMemo(() => {
    return batches.filter((b) => {
      const matchDate = b.transactionDate === deleteDate;
      const isMarketplace = b.platform === 'SHOPEE' || b.platform === 'TIKTOK';
      if (!matchDate || !isMarketplace) return false;
      if (deletePlatformFilter === 'ALL') return true;
      return b.platform === deletePlatformFilter;
    });
  }, [batches, deleteDate, deletePlatformFilter]);

  const totalQtyOnDeleteDate = useMemo(() => {
    return batchesOnDeleteDate.reduce((sum, b) => sum + (b.totalQty || 0), 0);
  }, [batchesOnDeleteDate]);

  // Execute Daily Report Deletion by Date
  const handleConfirmDeleteDailyReport = async () => {
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google terlebih dahulu.');
      openLoginModal();
      return;
    }

    try {
      setIsDeletingReport(true);
      const res = await deleteMarketplaceDailyReportByDate(deleteDate, deletePlatformFilter);
      await onRefreshData();
      setShowRollbackModal(false);
      setConfirmRollbackStep(false);
      showToast(
        'success',
        'Laporan Berhasil Dihapus & Stok Dikembalikan',
        `Laporan penjualan tanggal ${formatWIBDateDisplay(deleteDate)} (${res.deletedBatchesCount} batch file) berhasil dihapus. Stok sebanyak ${res.totalRestoredQty.toLocaleString()} unit telah dikembalikan ke saldo gudang.`
      );
    } catch (err: any) {
      showToast('error', 'Gagal Menghapus Laporan', err?.message || 'Terjadi kesalahan saat menghapus laporan.');
    } finally {
      setIsDeletingReport(false);
    }
  };

  // Execute Single Batch Deletion
  const handleConfirmDeleteSingleBatch = async () => {
    if (!batchToDelete) return;
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google terlebih dahulu.');
      openLoginModal();
      return;
    }

    try {
      setIsDeletingReport(true);
      const restored = await deleteSingleImportBatch(batchToDelete.id);
      await onRefreshData();
      showToast(
        'success',
        'Batch Berhasil Dihapus & Stok Dikembalikan',
        `Batch ${batchToDelete.id} (${batchToDelete.fileName}) berhasil dihapus. Stok sebanyak ${restored.toLocaleString()} unit telah dikembalikan ke saldo gudang.`
      );
      setBatchToDelete(null);
    } catch (err: any) {
      showToast('error', 'Gagal Menghapus Batch', err?.message || 'Terjadi kesalahan saat menghapus batch.');
    } finally {
      setIsDeletingReport(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Top Header */}
      <div className="bg-white px-5 py-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Stok Keluar Marketplace
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Integrasi upload penjualan Shopee dan TikTok Shop ke satu saldo persediaan gudang terpusat.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => {
                setPlatform('SHOPEE');
                setFile(null);
                setParsedRows([]);
                setDuplicateWarning(null);
              }}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                platform === 'SHOPEE'
                  ? 'bg-orange-500 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Shopee
            </button>
            <button
              type="button"
              onClick={() => {
                setPlatform('TIKTOK');
                setFile(null);
                setParsedRows([]);
                setDuplicateWarning(null);
              }}
              className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                platform === 'TIKTOK'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              TikTok Shop
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmRollbackStep(false);
              setShowRollbackModal(true);
            }}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <CalendarX className="w-3.5 h-3.5 text-rose-600" />
            <span>Hapus Laporan Harian</span>
          </button>

          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
              platform === 'SHOPEE'
                ? 'bg-orange-500 hover:bg-orange-600'
                : 'bg-slate-900 hover:bg-slate-800'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Penjualan {platform === 'SHOPEE' ? 'Shopee' : 'TikTok'}</span>
          </button>
        </div>
      </div>

      {/* Full-Width History of Marketplace Batches */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Riwayat Upload Penjualan {platform === 'SHOPEE' ? 'Shopee' : 'TikTok Shop'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Anda dapat melihat rincian, mengedit, atau menghapus batch spesifik langsung dari tabel
              </p>
            </div>
          </div>
          <span className="text-xs text-slate-500 font-medium tabular-nums">
            Total {platformBatches.length} batch tersimpan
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
              {platformBatches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Belum ada riwayat import untuk {platform}.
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
                          title="Edit tanggal transaksi, nama file, atau item pesanan dalam batch ini"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-amber-600" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBatchToDelete(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="Hapus batch ini dan kembalikan stok ke gudang (Rollback)"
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

      {/* Pop-Up Modal: Upload Penjualan Marketplace */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0 bg-slate-50/70">
              <div className="flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    platform === 'SHOPEE'
                      ? 'bg-orange-100 text-orange-600'
                      : 'bg-slate-200 text-slate-900'
                  }`}
                >
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Upload Penjualan {platform === 'SHOPEE' ? 'Shopee' : 'TikTok Shop'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Format minimal: <strong>Nama Produk</strong>, <strong>Qty</strong> (opsional: <strong>No Pesanan</strong>)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-end lg:self-auto text-xs">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setPlatform('SHOPEE');
                      setFile(null);
                      setParsedRows([]);
                      setDuplicateWarning(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                      platform === 'SHOPEE'
                        ? 'bg-orange-500 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Shopee
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlatform('TIKTOK');
                      setFile(null);
                      setParsedRows([]);
                      setDuplicateWarning(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                      platform === 'TIKTOK'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    TikTok
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => downloadSalesTemplate(platform, 'xlsx')}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>.XLSX</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate(platform, 'csv')}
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
                {/* Date */}
                <div className="lg:col-span-3 flex flex-col justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Tanggal Transaksi <span className="text-rose-500">*</span>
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
                    Tanggal saat pesanan dikirim / dipotong.
                  </p>
                </div>

                {/* File Picker */}
                <div className="lg:col-span-6">
                  <input
                    type="file"
                    id="marketplaceFileInput"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <label
                    htmlFor="marketplaceFileInput"
                    className="h-full min-h-[104px] border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/50 hover:bg-blue-50/30 rounded-xl px-4 py-3.5 cursor-pointer flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                          platform === 'SHOPEE'
                            ? 'bg-orange-50 text-orange-600 border-orange-100'
                            : 'bg-slate-100 text-slate-800 border-slate-200'
                        }`}
                      >
                        <FileSpreadsheet className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">
                          {file ? file.name : `Pilih File Penjualan ${platform === 'SHOPEE' ? 'Shopee' : 'TikTok'}`}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {file ? `${(file.size / 1024).toFixed(1)} KB · Klik untuk mengganti file` : 'Format .xlsx, .xls, atau .csv'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 font-semibold text-xs shrink-0 whitespace-nowrap">
                      {file ? 'Ganti' : 'Pilih File'}
                    </span>
                  </label>
                </div>

                {/* Centralized Inventory Note */}
                <div className="lg:col-span-3 p-3.5 bg-blue-50/60 border border-blue-200/80 rounded-xl flex flex-col justify-center space-y-1">
                  <p className="font-bold text-blue-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Persediaan Terpusat</span>
                  </p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Penjualan Shopee &amp; TikTok langsung memotong saldo master gudang yang sama.
                  </p>
                </div>
              </div>

              {duplicateWarning && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">{duplicateWarning}</p>
                    <p className="text-[11px] opacity-90">
                      Jika Anda yakin ini adalah transaksi baru, Anda dapat tetap melanjutkan konfirmasi.
                    </p>
                  </div>
                </div>
              )}

              {parsedRows.length > 0 && (
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                        Hasil Analisis &amp; Validasi Data
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Pencocokan nama produk marketplace dan verifikasi kecukupan stok gudang
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
                      <span className="text-slate-600">
                        Total: <strong className="text-slate-900">{parsedRows.length} baris</strong>
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-semibold">{analysis.validRowsCount} siap</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={analysis.unmatchedRowsCount > 0 ? 'text-amber-700 font-bold' : 'text-slate-500'}>
                        {analysis.unmatchedRowsCount} belum cocok
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className={analysis.stockIssues.length > 0 ? 'text-rose-600 font-bold' : 'text-slate-500'}>
                        {analysis.stockIssues.length} stok kurang
                      </span>
                    </div>
                  </div>

                  {analysis.stockIssues.length > 0 && (
                    <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-xs space-y-2">
                      <div className="flex items-center gap-1.5 font-bold">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Stok Gudang Tidak Mencukupi (Transaksi Ditolak):</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                        {analysis.stockIssues.map((issue) => (
                          <div
                            key={issue.productId}
                            className="flex justify-between items-center gap-2 text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-rose-200"
                          >
                            <span className="font-medium text-slate-800 truncate">{issue.productName}</span>
                            <span className="font-bold font-mono tabular-nums text-rose-700 shrink-0">
                              Tersedia {issue.availableStock} / Diminta {issue.demandedQty}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {analysis.unmatchedDistinctNames.length > 0 && (
                    <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl text-xs space-y-2.5">
                      <div>
                        <div className="flex items-center gap-1.5 font-bold text-amber-900">
                          <Link className="w-4 h-4 text-amber-700 shrink-0" />
                          <span>Produk Belum Terpetakan ke Master Barang ({analysis.unmatchedDistinctNames.length} produk):</span>
                        </div>
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Pilih master barang untuk memetakan nama produk marketplace ini secara permanen untuk upload berikutnya.
                        </p>
                      </div>

                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {analysis.unmatchedDistinctNames.map((raw) => (
                          <div
                            key={raw}
                            className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 p-2.5 bg-white rounded-xl border border-amber-200"
                          >
                            <span className="font-semibold text-slate-800 text-xs flex-1 min-w-0 break-words">
                              {raw}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <select
                                value={inlineMappings[raw] || ''}
                                onChange={(e) =>
                                  setInlineMappings((prev) => ({ ...prev, [raw]: e.target.value }))
                                }
                                className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs max-w-[260px] focus:outline-hidden focus:border-amber-500"
                              >
                                <option value="">-- Hubungkan ke Master --</option>
                                {activeProducts.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => handleSaveInlineMapping(raw, inlineMappings[raw])}
                                disabled={!inlineMappings[raw]}
                                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                              >
                                Simpan Alias
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="max-h-60 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 sticky top-0 text-slate-600 font-semibold uppercase tracking-wider text-[11px] border-b border-slate-200">
                          <tr>
                            <th className="py-2.5 px-3 w-14">No</th>
                            <th className="py-2.5 px-4">Nama Produk File</th>
                            <th className="py-2.5 px-4">Master Barang Gudang</th>
                            <th className="py-2.5 px-4 text-right whitespace-nowrap">Qty</th>
                            <th className="py-2.5 px-4 text-center whitespace-nowrap">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewPagination.paginatedItems.map((it, idx) => (
                            <tr key={previewPagination.startIndex + idx} className="hover:bg-slate-50">
                              <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px] tabular-nums">
                                {previewPagination.startIndex + idx + 1}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-slate-800">{it.rawName}</td>
                              <td className="py-2.5 px-4 text-slate-700 font-medium">
                                {it.matchedProduct ? (
                                  it.matchedProduct.name
                                ) : (
                                  <span className="text-amber-600 font-semibold italic text-[11px]">
                                    Belum terpetakan
                                  </span>
                                )}
                              </td>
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
                                    Cocok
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
                  <span>Pilih file penjualan {platform === 'SHOPEE' ? 'Shopee' : 'TikTok'} untuk validasi stok</span>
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
                  className={`px-5 py-2 rounded-xl font-bold text-xs text-white transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                    platform === 'SHOPEE'
                      ? 'bg-orange-500 hover:bg-orange-600 disabled:opacity-40'
                      : 'bg-slate-900 hover:bg-slate-800 disabled:opacity-40'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isProcessing ? 'Memproses Pengurangan Stok...' : 'Konfirmasi Import Penjualan'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pop-Up Modal: Hapus Laporan Harian Marketplace */}
      {showRollbackModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col"
            role="dialog"
            aria-modal="true"
          >
            <div className="px-6 py-4 bg-rose-600 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <CalendarX className="w-5 h-5 text-rose-200" />
                <div>
                  <h3 className="text-sm font-bold">Hapus Laporan Harian Marketplace</h3>
                  <p className="text-[11px] text-rose-100">
                    Koreksi salah tanggal atau upload ulang · Stok otomatis dikembalikan
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isDeletingReport) {
                    setShowRollbackModal(false);
                    setConfirmRollbackStep(false);
                  }
                }}
                disabled={isDeletingReport}
                className="p-1.5 rounded-lg text-rose-200 hover:text-white hover:bg-rose-700 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 text-xs text-slate-600 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Tanggal Transaksi
                  </label>
                  <input
                    type="date"
                    value={deleteDate}
                    onChange={(e) => {
                      setDeleteDate(e.target.value);
                      setConfirmRollbackStep(false);
                    }}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:border-rose-500 font-mono text-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Platform Marketplace
                  </label>
                  <select
                    value={deletePlatformFilter}
                    onChange={(e) => {
                      setDeletePlatformFilter(e.target.value as any);
                      setConfirmRollbackStep(false);
                    }}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:border-rose-500 font-medium text-slate-800"
                  >
                    <option value="ALL">Semua (Shopee &amp; TikTok)</option>
                    <option value="SHOPEE">Shopee Saja</option>
                    <option value="TIKTOK">TikTok Shop Saja</option>
                  </select>
                </div>
              </div>

              {batchesOnDeleteDate.length > 0 ? (
                <div className="p-3.5 bg-rose-50 rounded-xl border border-rose-200 text-rose-900 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-rose-800">
                      Ditemukan {batchesOnDeleteDate.length} file batch ({formatWIBDateDisplay(deleteDate)})
                    </span>
                    <span className="font-bold font-mono text-emerald-700">
                      +{totalQtyOnDeleteDate.toLocaleString()} Unit
                    </span>
                  </div>

                  <div className="max-h-32 overflow-y-auto space-y-1 p-2 bg-white rounded-lg border border-rose-200">
                    {batchesOnDeleteDate.map((b) => (
                      <div key={b.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono text-blue-600 font-semibold shrink-0">{b.id}</span>
                        <span className="truncate font-medium text-slate-700 flex-1">{b.fileName}</span>
                        <span className="font-bold font-mono text-rose-600 shrink-0">{b.totalQty} unit</span>
                      </div>
                    ))}
                  </div>

                  {confirmRollbackStep && (
                    <p className="text-[11px] font-semibold text-rose-800 bg-rose-100/80 px-3 py-2 rounded-lg border border-rose-300">
                      Konfirmasi Terakhir: Seluruh batch di atas akan dihapus permanen dan saldo gudang bertambah +{totalQtyOnDeleteDate.toLocaleString()} unit.
                    </p>
                  )}
                </div>
              ) : (
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-slate-500 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Tidak ada laporan penjualan pada tanggal {formatWIBDateDisplay(deleteDate)}</span>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isDeletingReport}
                onClick={() => {
                  setShowRollbackModal(false);
                  setConfirmRollbackStep(false);
                }}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
              >
                Batal
              </button>

              {!confirmRollbackStep ? (
                <button
                  type="button"
                  disabled={batchesOnDeleteDate.length === 0 || isDeletingReport}
                  onClick={() => setConfirmRollbackStep(true)}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Laporan Tanggal Ini</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isDeletingReport || batchesOnDeleteDate.length === 0}
                  onClick={handleConfirmDeleteDailyReport}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-xl transition-colors flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {isDeletingReport ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Mengembalikan Stok &amp; Menghapus...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Ya, Hapus &amp; Kembalikan Stok</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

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
                <h3 className="text-base font-bold">Hapus Batch Import Ini?</h3>
              </div>
              <button
                onClick={() => setBatchToDelete(null)}
                disabled={isDeletingReport}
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
                Batch dan seluruh transaksi terkait pesanan ini akan dihapus dari sistem. Saldo barang akan bertambah kembali sehingga Anda dapat meng-upload ulang file tersebut.
              </p>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isDeletingReport}
                  onClick={() => setBatchToDelete(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isDeletingReport}
                  onClick={handleConfirmDeleteSingleBatch}
                  className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isDeletingReport ? (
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
    </div>
  );
};
