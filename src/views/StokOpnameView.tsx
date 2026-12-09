import React, { useState, useEffect, useMemo } from 'react';
import { Product, StockOpnameSession, StockOpnameItem } from '../types/inventory';
import {
  saveStockOpnameDraft,
  confirmStockOpnameAdjustment,
  getAllStockOpnames,
} from '../services/inventoryService';
import { getTodayWIB, formatWIBDateDisplay, formatWIBDateTimeDisplay } from '../utils/dateUtils';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/NotificationToast';
import {
  ClipboardCheck,
  Search,
  Save,
  CheckCircle2,
  AlertTriangle,
  History,
  Eye,
  X,
  RotateCcw,
  Calendar,
} from 'lucide-react';
import { TablePagination, usePagination } from '../components/TablePagination';

interface StokOpnameViewProps {
  products: Product[];
  opnames: StockOpnameSession[];
  onRefreshData: () => Promise<void>;
}

export const StokOpnameView: React.FC<StokOpnameViewProps> = ({
  products,
  opnames,
  onRefreshData,
}) => {
  const { user, openLoginModal } = useAuth();
  const { showToast } = useToast();

  const [date, setDate] = useState<string>(getTodayWIB());
  const [notes, setNotes] = useState<string>('Stok Opname Rutin');
  const [search, setSearch] = useState<string>('');
  const [filterSelisihOnly, setFilterSelisihOnly] = useState<boolean>(false);

  // Map of physical counts by productId
  const [physicalCounts, setPhysicalCounts] = useState<Record<string, number>>({});
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});

  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [showReviewModal, setShowReviewModal] = useState<boolean>(false);
  const [selectedPastOpname, setSelectedPastOpname] = useState<StockOpnameSession | null>(null);

  // Initialize physical counts from products if empty
  useEffect(() => {
    setPhysicalCounts((prev) => {
      const initial: Record<string, number> = { ...prev };
      products.forEach((p) => {
        if (initial[p.id] === undefined) {
          initial[p.id] = p.currentStock; // default physical = system stock
        }
      });
      return initial;
    });
  }, [products]);

  // Load draft opname if any
  const handleLoadDraft = (session: StockOpnameSession) => {
    setActiveSessionId(session.id);
    setDate(session.date);
    setNotes(session.notes || '');

    const newCounts: Record<string, number> = {};
    const newNotes: Record<string, string> = {};

    session.items.forEach((it) => {
      newCounts[it.productId] = it.physicalStock;
      if (it.notes) newNotes[it.productId] = it.notes;
    });

    setPhysicalCounts((prev) => ({ ...prev, ...newCounts }));
    setItemNotes((prev) => ({ ...prev, ...newNotes }));
    showToast('info', 'Draft Dimuat', `Draft opname tanggal ${formatWIBDateDisplay(session.date)} telah dimuat.`);
  };

  // Compile items with computed differences
  const opnameItems: StockOpnameItem[] = useMemo(() => {
    return products.map((p) => {
      const physical = physicalCounts[p.id] !== undefined ? physicalCounts[p.id] : p.currentStock;
      const diff = physical - p.currentStock;
      return {
        productId: p.id,
        productName: p.name,
        systemStock: p.currentStock,
        physicalStock: physical,
        difference: diff,
        notes: itemNotes[p.id] || '',
      };
    });
  }, [products, physicalCounts, itemNotes]);

  // Filtered for table display
  const filteredItems = useMemo(() => {
    return opnameItems.filter((it) => {
      const matchSearch = it.productName.toLowerCase().includes(search.toLowerCase());
      if (!matchSearch) return false;
      if (filterSelisihOnly) return it.difference !== 0;
      return true;
    });
  }, [opnameItems, search, filterSelisihOnly]);

  const opnameItemsPagination = usePagination(filteredItems, 20);
  const opnamesHistoryPagination = usePagination(opnames, 10);
  const pastOpnameItemsPagination = usePagination(selectedPastOpname?.items || [], 20);

  // Summary of differences
  const summary = useMemo(() => {
    let matched = 0;
    let surplus = 0;
    let deficit = 0;
    let totalDiff = 0;

    opnameItems.forEach((it) => {
      totalDiff += it.difference;
      if (it.difference === 0) matched++;
      else if (it.difference > 0) surplus++;
      else deficit++;
    });

    return { matched, surplus, deficit, totalDiff, totalItems: opnameItems.length };
  }, [opnameItems]);

  const handlePhysicalChange = (productId: string, val: string) => {
    const num = Math.max(0, Number(val) || 0);
    setPhysicalCounts((prev) => ({ ...prev, [productId]: num }));
  };

  // Save Draft
  const handleSaveDraft = async () => {
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk menyimpan draft opname.');
      openLoginModal();
      return;
    }
    try {
      setIsSubmitting(true);
      const id = await saveStockOpnameDraft(
        activeSessionId,
        date,
        opnameItems,
        notes,
        user.email || 'Staf Gudang'
      );
      setActiveSessionId(id);
      showToast('success', 'Draft Tersimpan', 'Data hitung fisik sementara berhasil disimpan.');
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Menyimpan Draft', err?.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Confirm Adjustment
  const handleConfirmAdjustment = async () => {
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk menyesuaikan stok fisik.');
      openLoginModal();
      return;
    }
    try {
      setIsSubmitting(true);
      await confirmStockOpnameAdjustment(
        activeSessionId,
        date,
        opnameItems,
        notes,
        user.email || 'Staf Gudang'
      );
      showToast(
        'success',
        'Penyesuaian Stok Berhasil Dilakukan',
        'Semua selisih telah dicatat sebagai transaksi penyesuaian opname dan stok gudang kini telah sinkron dengan fisik.'
      );
      setShowReviewModal(false);
      setActiveSessionId('');
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Menyesuaikan Stok', err?.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header */}
      <div className="bg-white px-5 py-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Stok Opname Gudang</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pencocokan kuantitas fisik gudang dengan stok sistem dan pembuatan transaksi penyesuaian atomik.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 tabular-nums mr-1">
            <span>
              <strong className="font-semibold text-slate-800">{summary.totalItems}</strong> SKU
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-semibold text-slate-800">{opnames.length}</strong> sesi tercatat
            </span>
          </div>

          <button
            onClick={handleSaveDraft}
            disabled={isSubmitting}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 text-slate-600" />
            <span>Simpan Draft</span>
          </button>
          <button
            onClick={() => setShowReviewModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>Review &amp; Konfirmasi</span>
          </button>
        </div>
      </div>

      {/* Date & Note inputs */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-white p-5 rounded-2xl border border-slate-200 text-xs">
        <div className="md:col-span-4">
          <label className="block font-semibold text-slate-700 mb-1.5">Tanggal Stok Opname</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 font-mono focus:bg-white focus:outline-hidden focus:border-blue-500"
          />
        </div>
        <div className="md:col-span-8">
          <label className="block font-semibold text-slate-700 mb-1.5">Keterangan / Sesi Opname</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contoh: Stok Opname Awal Bulan November 2026..."
            className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 focus:bg-white focus:outline-hidden focus:border-blue-500"
          />
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-slate-200">
          <p className="text-[11px] text-slate-500 font-medium">Total Barang Dicek</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {summary.totalItems.toLocaleString()} <span className="text-xs font-sans font-semibold text-slate-500">SKU</span>
          </p>
        </div>
        <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40">
          <p className="text-[11px] text-emerald-700 font-medium">Stok Sesuai (Selisih 0)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-800 mt-1">
            {summary.matched.toLocaleString()} <span className="text-xs font-sans font-semibold text-emerald-700">SKU</span>
          </p>
        </div>
        <div className="p-4 rounded-2xl border border-blue-200 bg-blue-50/40">
          <p className="text-[11px] text-blue-700 font-medium">Fisik Lebih Banyak (+)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-blue-800 mt-1">
            {summary.surplus.toLocaleString()} <span className="text-xs font-sans font-semibold text-blue-700">SKU</span>
          </p>
        </div>
        <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50/40">
          <p className="text-[11px] text-rose-700 font-medium">Fisik Kurang (-)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-800 mt-1">
            {summary.deficit.toLocaleString()} <span className="text-xs font-sans font-semibold text-rose-700">SKU</span>
          </p>
        </div>
      </div>

      {/* Opname Count Input Table with Unified Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <h3 className="font-bold text-slate-900">Daftar Hitung Fisik Barang</h3>
            <span className="text-xs text-slate-400" aria-hidden="true">·</span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {filteredItems.length} item tampil
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={filterSelisihOnly}
                onChange={(e) => setFilterSelisihOnly(e.target.checked)}
                className="w-4 h-4 rounded text-blue-600 border-slate-300 cursor-pointer"
              />
              <span>Hanya tampilkan berselisih</span>
            </label>

            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Cari nama barang..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">No</th>
                <th className="py-3 px-4 min-w-[220px]">Nama Barang</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Stok Sistem</th>
                <th className="py-3 px-4 text-right w-36 whitespace-nowrap">Hitung Fisik</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">Selisih</th>
                <th className="py-3 px-4 min-w-[200px]">Catatan Perbedaan (Opsional)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    Tidak ada barang ditemukan.
                  </td>
                </tr>
              ) : (
                opnameItemsPagination.paginatedItems.map((it, idx) => {
                  let badge = (
                    <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                      0 (Sesuai)
                    </span>
                  );

                  if (it.difference > 0) {
                    badge = (
                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                        +{it.difference} (Lebih)
                      </span>
                    );
                  } else if (it.difference < 0) {
                    badge = (
                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
                        {it.difference} (Kurang)
                      </span>
                    );
                  }

                  return (
                    <tr
                      key={it.productId}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        it.difference !== 0 ? 'bg-amber-50/30' : ''
                      }`}
                    >
                      <td className="py-3 px-4 text-slate-400 font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {opnameItemsPagination.startIndex + idx + 1}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{it.productName}</td>
                      <td className="py-3 px-4 text-right font-bold font-mono tabular-nums text-slate-800 text-sm whitespace-nowrap">
                        {it.systemStock.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <input
                          type="number"
                          min="0"
                          value={it.physicalStock}
                          onChange={(e) => handlePhysicalChange(it.productId, e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-right font-extrabold font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg text-xs focus:outline-hidden focus:border-blue-500"
                        />
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">{badge}</td>
                      <td className="py-3 px-4">
                        <input
                          type="text"
                          placeholder="Keterangan..."
                          value={it.notes}
                          onChange={(e) =>
                            setItemNotes((prev) => ({ ...prev, [it.productId]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px] text-slate-700 focus:outline-hidden focus:border-blue-500"
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          currentPage={opnameItemsPagination.currentPage}
          totalPages={opnameItemsPagination.totalPages}
          totalItems={opnameItemsPagination.totalItems}
          pageSize={opnameItemsPagination.pageSize}
          startIndex={opnameItemsPagination.startIndex}
          endIndex={opnameItemsPagination.endIndex}
          onPageChange={opnameItemsPagination.setCurrentPage}
          onPageSizeChange={opnameItemsPagination.setPageSize}
          itemLabel="barang"
        />
      </div>

      {/* History of Past Opnames */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-bold text-slate-900">Riwayat Sesi Stok Opname</h3>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            Total {opnames.length} sesi tercatat
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">ID Sesi</th>
                <th className="py-3 px-3 whitespace-nowrap">Tanggal Opname</th>
                <th className="py-3 px-3 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 min-w-[180px]">Keterangan</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Total Selisih Net</th>
                <th className="py-3 px-3 whitespace-nowrap">Petugas</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {opnames.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Belum ada riwayat stok opname.
                  </td>
                </tr>
              ) : (
                opnamesHistoryPagination.paginatedItems.map((sess) => (
                  <tr key={sess.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-blue-600 whitespace-nowrap">{sess.id}</td>
                    <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                      {formatWIBDateDisplay(sess.date)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          sess.status === 'CONFIRMED'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {sess.status === 'CONFIRMED' ? 'Disesuaikan' : 'Draft'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-700">
                      {sess.notes || '-'}
                    </td>
                    <td className="py-3 px-3 text-right font-bold font-mono tabular-nums whitespace-nowrap">
                      <span
                        className={
                          sess.totalDifference > 0
                            ? 'text-blue-600'
                            : sess.totalDifference < 0
                            ? 'text-rose-600'
                            : 'text-slate-600'
                        }
                      >
                        {sess.totalDifference > 0 ? `+${sess.totalDifference}` : sess.totalDifference} Unit
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-500 whitespace-nowrap">{sess.createdBy}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {sess.status === 'DRAFT' && (
                          <button
                            onClick={() => handleLoadDraft(sess)}
                            className="px-2.5 py-1 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg text-[11px] font-semibold cursor-pointer"
                          >
                            Lanjutkan Draft
                          </button>
                        )}
                        <button
                          onClick={() => setSelectedPastOpname(sess)}
                          className="px-2.5 py-1 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> Detail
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
          currentPage={opnamesHistoryPagination.currentPage}
          totalPages={opnamesHistoryPagination.totalPages}
          totalItems={opnamesHistoryPagination.totalItems}
          pageSize={opnamesHistoryPagination.pageSize}
          startIndex={opnamesHistoryPagination.startIndex}
          endIndex={opnamesHistoryPagination.endIndex}
          onPageChange={opnamesHistoryPagination.setCurrentPage}
          onPageSizeChange={opnamesHistoryPagination.setPageSize}
          itemLabel="sesi opname"
        />
      </div>

      {/* Review & Confirm Modal */}
      {showReviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-800">
                  Konfirmasi Penyesuaian Stok Opname
                </h3>
                <p className="text-xs text-slate-500">
                  Tanggal Transaksi: {formatWIBDateDisplay(date)} | Petugas: {user?.email || 'Staf'}
                </p>
              </div>
              <button
                onClick={() => setShowReviewModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 mt-4 text-xs">
              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl text-blue-900 text-xs">
                <p className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-blue-600" /> Aturan Penyesuaian Stok:
                </p>
                <p className="text-[11px] mt-1 text-slate-600">
                  1. Riwayat stok terdahulu tidak akan dihapus atau diubah.<br />
                  2. Sistem akan membuat transaksi baru dengan tipe <strong>PENYESUAIAN_OPNAME</strong> untuk setiap barang yang memiliki selisih.<br />
                  3. Saldo fisik saat ini akan diperbarui persis sesuai dengan angka hitung fisik aktual.
                </p>
              </div>

              {/* Difference breakdown */}
              <h4 className="font-bold text-slate-800 pt-1">
                Barang yang Mengalami Penyesuaian ({summary.surplus + summary.deficit} SKU):
              </h4>

              <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 sticky top-0 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Nama Barang</th>
                      <th className="py-2 px-3 text-right">Stok Sistem</th>
                      <th className="py-2 px-3 text-right">Stok Fisik</th>
                      <th className="py-2 px-3 text-center">Selisih</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {opnameItems
                      .filter((it) => it.difference !== 0)
                      .map((it) => (
                        <tr key={it.productId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-slate-800">{it.productName}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">{it.systemStock}</td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900">{it.physicalStock}</td>
                          <td className="py-2 px-3 text-center font-bold">
                            <span
                              className={
                                it.difference > 0 ? 'text-blue-600' : 'text-rose-600'
                              }
                            >
                              {it.difference > 0 ? `+${it.difference}` : it.difference}
                            </span>
                          </td>
                        </tr>
                      ))}
                    {summary.surplus === 0 && summary.deficit === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          Semua stok fisik sama persis dengan stok sistem. Tidak ada selisih.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Batal / Edit Lagi
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmAdjustment}
                  className="px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs disabled:opacity-50"
                >
                  {isSubmitting ? 'Memproses Penyesuaian...' : 'Konfirmasi & Sinkronkan Stok'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Past Opname Detail Modal */}
      {selectedPastOpname && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">
                  Detail Riwayat Opname
                </span>
                <h3 className="text-base font-bold text-slate-800">
                  {selectedPastOpname.id}
                </h3>
                <p className="text-xs text-slate-500">
                  Tanggal: {formatWIBDateDisplay(selectedPastOpname.date)} | Petugas: {selectedPastOpname.createdBy}
                </p>
              </div>
              <button
                onClick={() => setSelectedPastOpname(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl text-slate-700">
                Keterangan: <strong>{selectedPastOpname.notes || '-'}</strong>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 sticky top-0 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Nama Barang</th>
                        <th className="py-2 px-3 text-right">Stok Sistem</th>
                        <th className="py-2 px-3 text-right">Stok Fisik</th>
                        <th className="py-2 px-3 text-center">Selisih</th>
                        <th className="py-2 px-3">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pastOpnameItemsPagination.paginatedItems.map((it) => (
                        <tr key={it.productId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-slate-800">{it.productName}</td>
                          <td className="py-2 px-3 text-right text-slate-600">{it.systemStock}</td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900">{it.physicalStock}</td>
                          <td className="py-2 px-3 text-center font-bold">
                            <span
                              className={
                                it.difference > 0
                                  ? 'text-blue-600'
                                  : it.difference < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }
                            >
                              {it.difference > 0 ? `+${it.difference}` : it.difference}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-500 text-[11px]">{it.notes || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  currentPage={pastOpnameItemsPagination.currentPage}
                  totalPages={pastOpnameItemsPagination.totalPages}
                  totalItems={pastOpnameItemsPagination.totalItems}
                  pageSize={pastOpnameItemsPagination.pageSize}
                  startIndex={pastOpnameItemsPagination.startIndex}
                  endIndex={pastOpnameItemsPagination.endIndex}
                  onPageChange={pastOpnameItemsPagination.setCurrentPage}
                  onPageSizeChange={pastOpnameItemsPagination.setPageSize}
                  itemLabel="barang"
                  compact
                />
              </div>

              <div className="flex justify-end pt-3 border-t border-slate-100">
                <button
                  onClick={() => setSelectedPastOpname(null)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
