import React, { useState, useMemo } from 'react';
import { Product, ProductMapping } from '../types/inventory';
import {
  saveProductMapping,
  deleteProductMapping,
  checkInventoryConsistency,
  ConsistencyCheckResult,
} from '../services/inventoryService';
import { downloadMasterTemplate, downloadSalesTemplate } from '../utils/exportImport';
import { formatWIBDateDisplay } from '../utils/dateUtils';
import { useToast } from '../components/NotificationToast';
import { useAuth } from '../context/AuthContext';
import {
  Settings,
  Link,
  Trash2,
  Plus,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  X,
  Loader2,
} from 'lucide-react';
import { TablePagination, usePagination } from '../components/TablePagination';

interface PengaturanViewProps {
  products: Product[];
  mappings: ProductMapping[];
  onRefreshData: () => Promise<void>;
}

export const PengaturanView: React.FC<PengaturanViewProps> = ({
  products,
  mappings,
  onRefreshData,
}) => {
  const { user, openLoginModal } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'MAPPING' | 'AUDIT' | 'TEMPLATES'>('MAPPING');

  // Mapping Form State
  const [platform, setPlatform] = useState<'SHOPEE' | 'TIKTOK'>('SHOPEE');
  const [rawName, setRawName] = useState<string>('');
  const [targetProductId, setTargetProductId] = useState<string>('');
  const [searchMapping, setSearchMapping] = useState<string>('');
  const [isSubmittingMapping, setIsSubmittingMapping] = useState<boolean>(false);
  const [showMappingModal, setShowMappingModal] = useState<boolean>(false);

  // Audit State
  const [auditResults, setAuditResults] = useState<ConsistencyCheckResult[] | null>(null);
  const [isRunningAudit, setIsRunningAudit] = useState<boolean>(false);

  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  // Filtered Mappings
  const filteredMappings = useMemo(() => {
    return mappings.filter((m) => {
      const matchSearch =
        m.rawName.toLowerCase().includes(searchMapping.toLowerCase()) ||
        m.targetProductName.toLowerCase().includes(searchMapping.toLowerCase());
      return matchSearch;
    });
  }, [mappings, searchMapping]);

  const mappingsPagination = usePagination(filteredMappings, 15);
  const auditPagination = usePagination(auditResults || [], 20);

  // Handle Add Mapping
  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk menambah pemetaan alias.');
      openLoginModal();
      return;
    }

    if (!rawName.trim()) {
      showToast('error', 'Validasi Gagal', 'Nama produk marketplace tidak boleh kosong.');
      return;
    }
    if (!targetProductId) {
      showToast('error', 'Validasi Gagal', 'Silakan pilih master barang gudang tujuan.');
      return;
    }

    const targetProd = products.find((p) => p.id === targetProductId);
    if (!targetProd) return;

    try {
      setIsSubmittingMapping(true);
      await saveProductMapping(platform, rawName.trim(), targetProd.id, targetProd.name);
      showToast(
        'success',
        'Alias Berhasil Disimpan',
        `"${rawName.trim()}" sekarang dipetakan ke "${targetProd.name}".`
      );
      setRawName('');
      setTargetProductId('');
      setShowMappingModal(false);
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Menyimpan Alias', err?.message);
    } finally {
      setIsSubmittingMapping(false);
    }
  };

  // Handle Delete Mapping
  const handleDeleteMapping = async (id: string, name: string) => {
    if (!user) {
      showToast('warning', 'Login Diperlukan', 'Silakan login dengan akun Google untuk menghapus pemetaan.');
      openLoginModal();
      return;
    }
    try {
      await deleteProductMapping(id);
      showToast('info', 'Alias Dihapus', `Pemetaan untuk "${name}" telah dihapus.`);
      await onRefreshData();
    } catch (err: any) {
      showToast('error', 'Gagal Menghapus', err?.message);
    }
  };

  // Run Consistency Check
  const handleRunAudit = async () => {
    try {
      setIsRunningAudit(true);
      const results = await checkInventoryConsistency();
      setAuditResults(results);

      const allConsistent = results.every((r) => r.isConsistent);
      if (allConsistent) {
        showToast(
          'success',
          'Pemeriksaan Selesai',
          `Semua ${results.length} barang memiliki saldo berjalan yang 100% konsisten dengan riwayat transaksi.`
        );
      } else {
        showToast(
          'warning',
          'Pemeriksaan Selesai',
          'Terdapat selisih antara saldo tersimpan dan rekapitulasi riwayat transaksi.'
        );
      }
    } catch (err: any) {
      showToast('error', 'Audit Gagal', err?.message);
    } finally {
      setIsRunningAudit(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Top Header */}
      <div className="bg-white px-5 py-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            Pengaturan &amp; Audit Sistem
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manajemen pemetaan alias produk marketplace, pemeriksaan konsistensi saldo, dan template berkas import.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="text-xs text-slate-500 tabular-nums">
            <strong className="font-semibold text-slate-800">{mappings.length}</strong> pemetaan alias aktif
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab('MAPPING');
              setShowMappingModal(true);
            }}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Pemetaan Alias</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-bold overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('MAPPING')}
          className={`pb-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'MAPPING'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Link className="w-4 h-4" />
          <span>Pemetaan Alias Produk Marketplace ({mappings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('AUDIT')}
          className={`pb-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'AUDIT'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Pemeriksaan Konsistensi Saldo</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('TEMPLATES')}
          className={`pb-3 border-b-2 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'TEMPLATES'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Download className="w-4 h-4" />
          <span>Template Berkas Import</span>
        </button>
      </div>

      {/* TAB 1: MAPPING */}
      {activeTab === 'MAPPING' && (
        <div className="space-y-5">
          {/* Full-Width Active Alias Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm">
                  <h3 className="font-bold text-slate-900">Daftar Pemetaan Alias Aktif</h3>
                  <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                  <span className="text-xs font-medium text-slate-500 tabular-nums">
                    {filteredMappings.length} aturan
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Nama produk marketplace yang cocok otomatis diarahkan ke master barang gudang
                </p>
              </div>
              <div className="relative w-full sm:w-64 shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Cari alias atau barang gudang..."
                  value={searchMapping}
                  onChange={(e) => setSearchMapping(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-400"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap w-28">Platform</th>
                    <th className="py-3 px-4 min-w-[260px]">Nama Produk Marketplace</th>
                    <th className="py-3 px-4 min-w-[220px]">Master Barang Gudang</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap w-24">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredMappings.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-12 text-center text-slate-400">
                        Belum ada pemetaan alias.
                      </td>
                    </tr>
                  ) : (
                    mappingsPagination.paginatedItems.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              m.marketplace === 'SHOPEE'
                                ? 'bg-orange-100 text-orange-800'
                                : 'bg-slate-900 text-white'
                            }`}
                          >
                            {m.marketplace}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 leading-snug">
                          {m.rawName}
                        </td>
                        <td className="py-3 px-4 text-blue-700 font-semibold leading-snug">
                          {m.targetProductName}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleDeleteMapping(m.id, m.rawName)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
                            title="Hapus Pemetaan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              currentPage={mappingsPagination.currentPage}
              totalPages={mappingsPagination.totalPages}
              totalItems={mappingsPagination.totalItems}
              pageSize={mappingsPagination.pageSize}
              startIndex={mappingsPagination.startIndex}
              endIndex={mappingsPagination.endIndex}
              onPageChange={mappingsPagination.setCurrentPage}
              onPageSizeChange={mappingsPagination.setPageSize}
              itemLabel="pemetaan"
            />
          </div>
        </div>
      )}

      {/* TAB 2: DATA CONSISTENCY AUDIT */}
      {activeTab === 'AUDIT' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Pemeriksaan Konsistensi Saldo vs Riwayat Transaksi
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Verifikasi matematis untuk memastikan saldo fisik di database sama persis dengan rekapitulasi seluruh transaksi masuk, keluar, dan penyesuaian.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunAudit}
              disabled={isRunningAudit}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isRunningAudit ? 'animate-spin' : ''}`} />
              <span>{isRunningAudit ? 'Memeriksa Saldo...' : 'Jalankan Audit Konsistensi'}</span>
            </button>
          </div>

          {!auditResults ? (
            <div className="p-10 text-center text-slate-400 border-2 border-dashed border-slate-200 rounded-2xl">
              <ShieldCheck className="w-10 h-10 mx-auto text-slate-300 mb-2" />
              <p className="text-xs font-medium text-slate-600">Audit belum dijalankan.</p>
              <p className="text-[11px] text-slate-400 mt-1">
                Klik tombol &ldquo;Jalankan Audit Konsistensi&rdquo; di atas untuk memverifikasi seluruh perhitungan stok.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
                  <p className="text-[11px] text-slate-500 font-medium">Total Barang Diaudit</p>
                  <p className="text-xl font-bold font-mono text-slate-900 mt-0.5">
                    {auditResults.length} SKU
                  </p>
                </div>
                <div className="p-4 bg-emerald-50/70 rounded-xl border border-emerald-200">
                  <p className="text-[11px] text-emerald-700 font-semibold">100% Konsisten</p>
                  <p className="text-xl font-bold font-mono text-emerald-800 mt-0.5">
                    {auditResults.filter((r) => r.isConsistent).length} SKU
                  </p>
                </div>
                <div className="p-4 bg-rose-50/70 rounded-xl border border-rose-200">
                  <p className="text-[11px] text-rose-700 font-semibold">Selisih Matematis</p>
                  <p className="text-xl font-bold font-mono text-rose-800 mt-0.5">
                    {auditResults.filter((r) => !r.isConsistent).length} SKU
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                      <tr>
                        <th className="py-3 px-4 min-w-[220px]">Nama Barang</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Saldo DB</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Hasil Ledger</th>
                        <th className="py-3 px-3 text-center whitespace-nowrap">Status</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Total In</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">Total Out</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Transaksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {auditPagination.paginatedItems.map((r) => (
                        <tr key={r.productId} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-4 font-semibold text-slate-900">{r.productName}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                            {r.dbStock.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-blue-700">
                            {r.calculatedStock.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            {r.isConsistent ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Konsisten
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-200">
                                <AlertTriangle className="w-3.5 h-3.5" /> Selisih {r.dbStock - r.calculatedStock}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 font-bold">
                            +{r.totalIn.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600 font-bold">
                            -{r.totalOut.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right text-slate-500 font-mono tabular-nums">
                            {r.transactionCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  currentPage={auditPagination.currentPage}
                  totalPages={auditPagination.totalPages}
                  totalItems={auditPagination.totalItems}
                  pageSize={auditPagination.pageSize}
                  startIndex={auditPagination.startIndex}
                  endIndex={auditPagination.endIndex}
                  onPageChange={auditPagination.setCurrentPage}
                  onPageSizeChange={auditPagination.setPageSize}
                  itemLabel="SKU"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DOWNLOAD TEMPLATES */}
      {activeTab === 'TEMPLATES' && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-5">
          <div className="pb-3.5 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-900">Unduh Format Template Berkas</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Gunakan format resmi ini untuk memastikan data tidak mengalami error saat proses import.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Master Template */}
            <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                  <FileSpreadsheet className="w-5 h-5 text-blue-600 shrink-0" />
                  <span>Template Master Barang (Saldo Awal)</span>
                </div>
                <p className="text-xs text-slate-500">
                  Format kolom: <strong>Nama Barang</strong>, <strong>Qty</strong>, dan opsional <strong>Barcode</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadMasterTemplate('xlsx')}
                  className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .XLSX
                </button>
                <button
                  type="button"
                  onClick={() => downloadMasterTemplate('csv')}
                  className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .CSV
                </button>
              </div>
            </div>

            {/* Shopee Template */}
            <div className="p-5 rounded-2xl border border-orange-200 bg-orange-50/40 flex flex-col justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-orange-950 font-bold text-sm">
                  <FileSpreadsheet className="w-5 h-5 text-orange-500 shrink-0" />
                  <span>Template Penjualan Shopee</span>
                </div>
                <p className="text-xs text-slate-500">
                  Format: <strong>Nama Produk</strong>, <strong>Qty</strong>, dan opsional <strong>No Pesanan</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Shopee', 'xlsx')}
                  className="px-3 py-1.5 bg-white border border-orange-300 hover:bg-orange-50 text-orange-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .XLSX
                </button>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Shopee', 'csv')}
                  className="px-3 py-1.5 bg-white border border-orange-300 hover:bg-orange-50 text-orange-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .CSV
                </button>
              </div>
            </div>

            {/* TikTok Template */}
            <div className="p-5 rounded-2xl border border-slate-800 bg-slate-900 text-white flex flex-col justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <FileSpreadsheet className="w-5 h-5 text-cyan-400 shrink-0" />
                  <span>Template Penjualan TikTok Shop</span>
                </div>
                <p className="text-xs text-slate-300">
                  Format: <strong>Nama Produk</strong>, <strong>Qty</strong>, dan opsional <strong>No Pesanan</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('TikTok', 'xlsx')}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .XLSX
                </button>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('TikTok', 'csv')}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .CSV
                </button>
              </div>
            </div>

            {/* Penjualan Umum Template */}
            <div className="p-5 rounded-2xl border border-blue-200 bg-blue-50/40 flex flex-col justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-blue-950 font-bold text-sm">
                  <FileSpreadsheet className="w-5 h-5 text-blue-600 shrink-0" />
                  <span>Template Penjualan Umum</span>
                </div>
                <p className="text-xs text-slate-500">
                  Format minimalis 2 kolom: <strong>Nama Barang</strong> dan <strong>Qty</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Umum', 'xlsx')}
                  className="px-3 py-1.5 bg-white border border-blue-300 hover:bg-blue-50 text-blue-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .XLSX
                </button>
                <button
                  type="button"
                  onClick={() => downloadSalesTemplate('Umum', 'csv')}
                  className="px-3 py-1.5 bg-white border border-blue-300 hover:bg-blue-50 text-blue-800 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Unduh .CSV
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Pop-Up Modal: Tambah Pemetaan Alias Baru */}
      {showMappingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                  <Link className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Tambah Pemetaan Alias Baru</h3>
                  <p className="text-[11px] text-slate-500">
                    Hubungkan judul iklan marketplace ke master barang gudang
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmittingMapping}
                onClick={() => setShowMappingModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddMapping} className="text-xs">
              <div className="p-5 sm:p-6 space-y-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Platform Marketplace <span className="text-rose-500">*</span>
                  </label>
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
                    <button
                      type="button"
                      onClick={() => setPlatform('SHOPEE')}
                      className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                        platform === 'SHOPEE'
                          ? 'bg-orange-500 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Shopee
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlatform('TIKTOK')}
                      className={`px-3.5 py-1.5 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap ${
                        platform === 'TIKTOK'
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      TikTok Shop
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Nama Produk di Marketplace (Judul Iklan) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: Serum Brand A Botol 30ml Original BPOM"
                    value={rawName}
                    onChange={(e) => setRawName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-500 text-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Master Barang Gudang Tujuan <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    value={targetProductId}
                    onChange={(e) => setTargetProductId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-500 text-slate-800"
                  >
                    <option value="">-- Pilih Barang di Gudang --</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isSubmittingMapping}
                  onClick={() => setShowMappingModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingMapping}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
                >
                  {isSubmittingMapping ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Simpan Alias</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
