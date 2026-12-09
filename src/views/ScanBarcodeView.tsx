import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Product, StockTransaction } from '../types/inventory';
import {
  useScannerSession,
  OUT_MODES,
  IN_MODES,
} from '../context/ScannerSessionContext';
import { formatWIBDateDisplay, formatWIBTimeDisplay } from '../utils/dateUtils';
import { CameraBarcodeReader } from '../components/CameraBarcodeReader';
import { TablePagination, usePagination } from '../components/TablePagination';
import {
  ScanBarcode,
  Camera,
  CameraOff,
  Search,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  ArrowDownLeft,
  Volume2,
  VolumeX,
  Zap,
  ShoppingCart,
  Link2,
  RotateCcw,
  Loader2,
  Keyboard,
  Barcode,
  History,
  X,
  Smartphone,
  QrCode,
  Wifi,
  Power,
} from 'lucide-react';

interface ScanBarcodeViewProps {
  products: Product[];
  transactions: StockTransaction[];
  onRefreshData: () => Promise<void>;
  onOpenPhoneScannerMode?: () => void;
}

export const ScanBarcodeView: React.FC<ScanBarcodeViewProps> = ({
  products,
  transactions,
  onOpenPhoneScannerMode,
}) => {
  const {
    direction,
    scanMode,
    setScanMode,
    handleSelectDirection: switchDirection,
    autoProcessMode,
    setAutoProcessMode,
    soundEnabled,
    setSoundEnabled,
    cart,
    setCart,
    highlightedProductId,
    txDate,
    setTxDate,
    referenceNo,
    setReferenceNo,
    notes,
    setNotes,
    isSubmitting,
    feedback,
    setFeedback,
    cartValidation,
    handleUpdateCartQty,
    handleRemoveCartItem,
    handleCommitCart,
    addProductToSession,
    handleProcessScannedCode,
    unknownBarcode,
    setUnknownBarcode,
    bindTargetProductId,
    setBindTargetProductId,
    bindSearch,
    setBindSearch,
    isBindingBarcode,
    handleBindUnknownBarcode,
    remoteSession,
    isCreatingRemoteSession,
    setShowRemoteQrModal,
    phoneConnected,
    connectedDeviceLabel,
    remoteScanCount,
    handleStartOrShowRemoteScanner,
    handleDisconnectRemoteScanner,
  } = useScannerSession();

  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [barcodeInput, setBarcodeInput] = useState<string>('');
  const [manualSearch, setManualSearch] = useState<string>('');
  const [manualQty, setManualQty] = useState<number>(1);

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  // Manual search fallback results
  const manualFilteredProducts = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    const list = activeProducts.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
    return list.slice(0, 30);
  }, [activeProducts, manualSearch]);

  // Product picker for linking unknown barcode
  const bindFilteredProducts = useMemo(() => {
    const q = bindSearch.trim().toLowerCase();
    return activeProducts
      .filter((p) => {
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
      })
      .slice(0, 20);
  }, [activeProducts, bindSearch]);

  // Recent barcode/POS transactions from Firestore history
  const recentScanTransactions = useMemo(() => {
    return transactions
      .filter(
        (tx) =>
          tx.id.startsWith('TX-SCAN') ||
          (tx.notes || '').includes('[Scan Barcode]') ||
          (tx.notes || '').includes('[Input Manual]') ||
          (tx.notes || '').includes('[Scan + Manual]')
      )
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [transactions]);

  const historyPagination = usePagination(recentScanTransactions, 10);

  // Focus barcode input on mount
  useEffect(() => {
    barcodeInputRef.current?.focus();
  }, []);

  const handleSelectDirection = (nextDir: 'OUT' | 'IN') => {
    switchDirection(nextDir);
    setTimeout(() => barcodeInputRef.current?.focus(), 40);
  };

  // Submit scanner input bar
  const handleBarcodeFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    handleProcessScannedCode(barcodeInput);
    setBarcodeInput('');
    barcodeInputRef.current?.focus();
  };

  // Cashier keyboard shortcut: F2 or Ctrl+Enter commits cart
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) && cart.length > 0 && !isSubmitting) {
        e.preventDefault();
        handleCommitCart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart.length, isSubmitting, handleCommitCart]);

  const activeSubModes = direction === 'OUT' ? OUT_MODES : IN_MODES;
  const activeModeLabel =
    activeSubModes.find((m) => m.id === scanMode)?.label || scanMode;

  const formatTxTypeLabel = (type: string) => {
    switch (type) {
      case 'MASUK':
        return 'Stok Masuk';
      case 'RETUR':
        return 'Retur Masuk';
      case 'KELUAR_SHOPEE':
        return 'Keluar Shopee';
      case 'KELUAR_TIKTOK':
        return 'Keluar TikTok';
      case 'KELUAR_PENJUALAN':
        return 'Penjualan Kasir';
      case 'KELUAR_NON_PENJUALAN':
        return 'Non-Penjualan';
      default:
        return type;
    }
  };

  return (
    <div className="space-y-5">
      {/* Top POS Bar */}
      <div className="bg-white px-5 py-4 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Scan Barcode Kasir &amp; Gudang</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Scan barang keluar atau masuk dengan scanner USB/Bluetooth, kamera HP wireless (QR), kamera perangkat, atau input manual.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Wireless Phone Scanner QR Button (Laptop -> Phone) */}
          <button
            type="button"
            disabled={isCreatingRemoteSession}
            onClick={handleStartOrShowRemoteScanner}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              remoteSession
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
            }`}
          >
            {isCreatingRemoteSession ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : remoteSession ? (
              <QrCode className="w-3.5 h-3.5" />
            ) : (
              <Smartphone className="w-3.5 h-3.5" />
            )}
            <span>
              {remoteSession
                ? phoneConnected
                  ? `HP Terhubung (${remoteScanCount})`
                  : `QR HP (${remoteSession.id})`
                : 'Hubungkan Scanner HP'}
            </span>
          </button>

          {/* Phone-side shortcut: use THIS mobile device to send scans to a laptop */}
          {onOpenPhoneScannerMode && (
            <button
              type="button"
              onClick={onOpenPhoneScannerMode}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors cursor-pointer whitespace-nowrap"
              title="Buka mode kamera HP untuk mengirim scan ke layar laptop lain"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>Sambungkan ke Laptop</span>
            </button>
          )}

          {/* Sound Toggle */}
          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              soundEnabled
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
            title="Aktifkan/matikan bunyi beep scanner kasir"
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{soundEnabled ? 'Suara Beep' : 'Suara Mati'}</span>
          </button>

          {/* Processing Mode Toggle: Cart vs Instant */}
          <div className="flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setAutoProcessMode(false)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer whitespace-nowrap ${
                !autoProcessMode
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>Mode Keranjang</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoProcessMode(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer whitespace-nowrap ${
                autoProcessMode
                  ? 'bg-amber-500 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Setiap 1x scan langsung otomatis memotong/menambah stok di database"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Auto Langsung</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Wireless Phone Scanner Strip (visible while session is active) */}
      {remoteSession && (
        <div
          className={`px-4 py-3 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
            phoneConnected
              ? 'bg-emerald-50/90 border-emerald-200 text-emerald-950'
              : 'bg-blue-50/80 border-blue-200 text-blue-950'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                phoneConnected ? 'bg-emerald-600 text-white' : 'bg-blue-600 text-white'
              }`}
            >
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="font-bold leading-snug">
                {phoneConnected
                  ? `${connectedDeviceLabel || 'Kamera HP'} Terhubung — Siap Menerima Scan`
                  : 'Mode Scanner HP Aktif — Menunggu HP Memindai QR Code'}
              </p>
              <p className="text-[11px] opacity-85 font-mono">
                Kode: {remoteSession.id} · PIN: {remoteSession.pairingToken}
                {phoneConnected ? ` · ${remoteScanCount} barcode diterima` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowRemoteQrModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5 text-blue-600" />
              <span>Tampilkan QR</span>
            </button>
            <button
              type="button"
              onClick={handleDisconnectRemoteScanner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Power className="w-3.5 h-3.5" />
              <span>Putuskan</span>
            </button>
          </div>
        </div>
      )}

      {/* Direction & Status Selector */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleSelectDirection('OUT')}
            className={`flex items-center justify-between p-4 rounded-xl border-2 text-left transition-all cursor-pointer ${
              direction === 'OUT'
                ? 'border-rose-600 bg-rose-50/70 text-rose-950'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  direction === 'OUT'
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <ArrowUpRight className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight">Barang Keluar (Potong Stok)</p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  Penjualan kasir, Shopee, TikTok, atau pengeluaran non-penjualan
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-mono font-bold px-2 py-1 rounded-lg ${
                direction === 'OUT' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-500'
              }`}
            >
              − STOK
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectDirection('IN')}
            className={`flex items-center justify-between p-4 rounded-xl border-2 text-left transition-all cursor-pointer ${
              direction === 'IN'
                ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  direction === 'IN'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <ArrowDownLeft className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight">Barang Masuk (Tambah Stok)</p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  Penerimaan barang supplier, restock gudang, atau retur penjualan
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-mono font-bold px-2 py-1 rounded-lg ${
                direction === 'IN' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
              }`}
            >
              + STOK
            </span>
          </button>
        </div>

        {/* Sub-status Channel Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <span className="text-xs font-semibold text-slate-500 mr-1">Kategori Transaksi:</span>
          {activeSubModes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setScanMode(m.id);
                barcodeInputRef.current?.focus();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                scanMode === m.id
                  ? direction === 'OUT'
                    ? 'bg-rose-600 text-white'
                    : 'bg-emerald-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main 2-Column Cashier Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Scanner Bar + Camera + Manual Fallback */}
        <div className="lg:col-span-5 space-y-5">
          {/* Barcode Scanner Input Panel */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ScanBarcode className="w-5 h-5 text-blue-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Area Scan Barcode</h3>
              </div>
              <button
                type="button"
                onClick={() => setCameraOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  cameraOpen
                    ? 'bg-slate-900 text-white'
                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200'
                }`}
              >
                {cameraOpen ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                <span>{cameraOpen ? 'Matikan Kamera' : 'Scan via Kamera'}</span>
              </button>
            </div>

            {/* Live Camera Reader (collapsible) */}
            <CameraBarcodeReader
              isActive={cameraOpen}
              onDetected={(code) => handleProcessScannedCode(code)}
              onClose={() => setCameraOpen(false)}
            />

            {/* Always-ready USB / Bluetooth Hardware Scanner Input */}
            <form onSubmit={handleBarcodeFormSubmit} className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Scan dengan Alat Barcode (USB/Bluetooth) atau Ketik Kode
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Arahkan scanner ke sini & tekan Enter..."
                    autoComplete="off"
                    className="w-full pl-9 pr-3 py-2.5 text-sm font-mono font-semibold bg-slate-50 border-2 border-blue-200 focus:border-blue-600 focus:bg-white rounded-xl focus:outline-hidden text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!barcodeInput.trim() || isSubmitting}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Scan
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Mendukung scanner laser/wireless (otomatis Enter), kode EAN-13/Code-128, maupun ID Barang (<span className="font-mono">PRD-...</span>).
              </p>
            </form>

            {/* Instant Feedback Banner */}
            {feedback && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : feedback.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-blue-50 border-blue-200 text-blue-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold leading-snug">{feedback.title}</p>
                  <p className="text-[11px] opacity-90 mt-0.5">{feedback.detail}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                  aria-label="Tutup pesan"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Quick Recovery: Bind Unknown Barcode to Existing Product */}
            {unknownBarcode && (
              <div className="p-3.5 rounded-xl bg-amber-50/90 border border-amber-200 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-amber-950">
                    <Link2 className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Hubungkan Barcode Baru</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUnknownBarcode(null)}
                    className="text-amber-700 hover:text-amber-900 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-amber-900">
                  Kode <span className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-amber-200">{unknownBarcode}</span> belum terdaftar. Pilih barang di bawah untuk mendaftarkannya sekaligus langsung masuk transaksi:
                </p>
                <input
                  type="text"
                  value={bindSearch}
                  onChange={(e) => setBindSearch(e.target.value)}
                  placeholder="Filter nama barang..."
                  className="w-full px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg text-xs focus:outline-hidden focus:border-amber-500"
                />
                <select
                  value={bindTargetProductId}
                  onChange={(e) => setBindTargetProductId(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-amber-300 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:border-amber-500"
                >
                  <option value="">-- Pilih Barang dari Master --</option>
                  {bindFilteredProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stok: {p.currentStock}{p.barcode ? ` · Barcode lama: ${p.barcode}` : ''})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!bindTargetProductId || isBindingBarcode}
                  onClick={handleBindUnknownBarcode}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg transition-colors disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {isBindingBarcode ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>Simpan Barcode &amp; Tambahkan Barang</span>
                </button>
              </div>
            )}
          </div>

          {/* Manual Fallback Panel (when scanner hardware errors or barcode is damaged) */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-slate-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Input Manual (Cadangan Scanner)</h3>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-500">Qty:</span>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={manualQty}
                  onChange={(e) => setManualQty(Math.max(1, Number(e.target.value) || 1))}
                  className="w-16 px-2 py-1 text-center font-mono tabular-nums font-bold bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-hidden focus:border-blue-500"
                  aria-label="Qty tambah manual"
                />
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={manualSearch}
                onChange={(e) => setManualSearch(e.target.value)}
                placeholder="Cari nama barang / barcode jika scanner error..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-500"
              />
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl">
              {manualFilteredProducts.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Tidak ada barang aktif yang cocok dengan pencarian.
                </div>
              ) : (
                manualFilteredProducts.map((p) => {
                  const isOutAndEmpty = direction === 'OUT' && p.currentStock <= 0;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 truncate">{p.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {p.barcode ? `${p.barcode} · ` : ''}Stok:{' '}
                          <span
                            className={
                              p.currentStock <= 0
                                ? 'text-rose-600 font-bold'
                                : 'text-slate-700 font-semibold'
                            }
                          >
                            {p.currentStock.toLocaleString()}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isOutAndEmpty || isSubmitting}
                        onClick={() => addProductToSession(p, manualQty, 'MANUAL')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors shrink-0 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          direction === 'IN'
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                            : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Supermarket Cart / Instant Mode Panel */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
          {/* Transaction Metadata Header */}
          <div className="p-5 border-b border-slate-200 space-y-3 bg-slate-50/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {autoProcessMode ? 'Mode Auto-Proses Langsung Aktif' : 'Keranjang Transaksi Kasir'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Status aktif:{' '}
                  <strong className={direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'}>
                    {activeModeLabel}
                  </strong>
                </p>
              </div>
              {!autoProcessMode && cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Kosongkan Keranjang</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Tanggal Transaksi
                </label>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  No. Struk / Referensi
                </label>
                <input
                  type="text"
                  maxLength={128}
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  placeholder="Contoh: POS-001 / SO-123"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono text-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Nama kasir / kurir / ket."
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-hidden focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Cart Body OR Instant Mode Explanation */}
          {autoProcessMode ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
                <Zap className="w-6 h-6" />
              </div>
              <h4 className="text-sm font-bold text-slate-900">
                Setiap 1x Scan Langsung Memperbarui Stok Gudang
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Dalam mode <strong>Auto Langsung</strong>, begitu barcode terbaca oleh scanner atau kamera, sistem langsung{' '}
                <strong>{direction === 'IN' ? 'menambah (+1)' : 'memotong (-1)'}</strong> stok barang tersebut di database dan mencatatnya ke laporan secara real-time.
              </p>
              <button
                type="button"
                onClick={() => setAutoProcessMode(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>Kembali ke Mode Keranjang Kasir</span>
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto flex-1 min-h-[260px]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="py-3 px-3 w-10 whitespace-nowrap">#</th>
                      <th className="py-3 px-3 min-w-[180px]">Barang</th>
                      <th className="py-3 px-3 text-center w-36 whitespace-nowrap">Qty</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">Dampak Stok</th>
                      <th className="py-3 px-3 text-center w-12 whitespace-nowrap">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {cart.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-16 text-center text-slate-400">
                          <ScanBarcode className="w-10 h-10 mx-auto mb-2.5 text-slate-300" />
                          <p className="text-sm font-semibold text-slate-500">
                            Keranjang scan masih kosong
                          </p>
                          <p className="text-xs text-slate-400 mt-1">
                            Scan barcode barang atau pilih dari daftar Input Manual di sebelah kiri.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      cart.map((item, idx) => {
                        const liveProd = productById.get(item.productId);
                        const currentStock = liveProd?.currentStock ?? 0;
                        const projectedStock =
                          direction === 'IN'
                            ? currentStock + item.qty
                            : currentStock - item.qty;
                        const isInsufficient = direction === 'OUT' && projectedStock < 0;
                        const isHighlighted = highlightedProductId === item.productId;

                        return (
                          <tr
                            key={item.productId}
                            className={`transition-colors ${
                              isInsufficient
                                ? 'bg-rose-50/70'
                                : isHighlighted
                                ? 'bg-blue-50/90'
                                : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <td className="py-3 px-3 text-slate-400 font-mono tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-3 px-3">
                              <p className="font-semibold text-slate-900">{item.productName}</p>
                              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                                {item.barcode || item.productId} ·{' '}
                                <span className="font-sans">
                                  {item.inputMethod === 'SCAN' ? 'Scan' : 'Manual'}
                                </span>
                              </p>
                              {isInsufficient && (
                                <p className="text-[11px] font-semibold text-rose-700 mt-1">
                                  Stok tidak mencukupi (tersedia {currentStock.toLocaleString()} unit)
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCartQty(item.productId, item.qty - 1)}
                                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                                  aria-label="Kurangi qty"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  value={item.qty}
                                  onChange={(e) =>
                                    handleUpdateCartQty(item.productId, Number(e.target.value))
                                  }
                                  className="w-14 py-1 text-center font-mono tabular-nums font-bold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-hidden focus:border-blue-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCartQty(item.productId, item.qty + 1)}
                                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                                  aria-label="Tambah qty"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <span className="text-slate-500">{currentStock.toLocaleString()}</span>
                              <span className="mx-1.5 text-slate-400">→</span>
                              <span
                                className={`font-bold ${
                                  isInsufficient
                                    ? 'text-rose-600'
                                    : direction === 'IN'
                                    ? 'text-emerald-700'
                                    : 'text-blue-700'
                                }`}
                              >
                                {projectedStock.toLocaleString()}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveCartItem(item.productId)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                title="Hapus dari keranjang"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Supermarket Checkout Footer */}
              <div className="p-5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-6">
                  <div>
                    <p className="text-[11px] text-slate-500">Jumlah Jenis Barang</p>
                    <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {cartValidation.totalItems} item
                    </p>
                  </div>
                  <div className="h-8 w-px bg-slate-200" />
                  <div>
                    <p className="text-[11px] text-slate-500">
                      Total Unit {direction === 'IN' ? 'Masuk' : 'Keluar'}
                    </p>
                    <p
                      className={`text-lg font-bold font-mono tabular-nums ${
                        direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {direction === 'IN' ? '+' : '-'}
                      {cartValidation.totalUnits.toLocaleString()} unit
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={cart.length === 0 || cartValidation.hasError || isSubmitting}
                  onClick={handleCommitCart}
                  className={`inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-white shadow-xs transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap ${
                    direction === 'IN'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Memproses...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {direction === 'IN'
                          ? `Simpan & Tambah Stok (${cartValidation.totalUnits})`
                          : `Simpan & Potong Stok (${cartValidation.totalUnits})`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Recent Barcode Scan Transactions Log */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-blue-600 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">Riwayat Transaksi Scan Barcode</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Semua transaksi barang masuk &amp; keluar dari menu Scan Barcode tercatat otomatis di Laporan Stok dan Kartu Stok.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
            {recentScanTransactions.length} transaksi
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">Tanggal &amp; Jam</th>
                <th className="py-3 px-3 whitespace-nowrap">Kategori</th>
                <th className="py-3 px-3 whitespace-nowrap">No. Referensi</th>
                <th className="py-3 px-4 min-w-[200px]">Nama Barang</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Perubahan</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Saldo Akhir</th>
                <th className="py-3 px-4 min-w-[160px]">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {recentScanTransactions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Belum ada riwayat transaksi dari menu Scan Barcode.
                  </td>
                </tr>
              ) : (
                historyPagination.paginatedItems.map((tx) => (
                  <tr key={tx.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-600">
                      {formatWIBDateDisplay(tx.date)} · {formatWIBTimeDisplay(tx.createdAt)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-semibold">
                      <span
                        className={
                          tx.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'
                        }
                      >
                        {formatTxTypeLabel(tx.type)}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {tx.referenceNo || '-'}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      {tx.productName}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        tx.direction === 'IN' ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {tx.direction === 'IN' ? `+${tx.qty.toLocaleString()}` : `-${tx.qty.toLocaleString()}`}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {tx.balanceAfter.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-[11px] text-slate-500 max-w-xs truncate">
                      {tx.notes || '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <TablePagination
          currentPage={historyPagination.currentPage}
          totalPages={historyPagination.totalPages}
          totalItems={historyPagination.totalItems}
          pageSize={historyPagination.pageSize}
          startIndex={historyPagination.startIndex}
          endIndex={historyPagination.endIndex}
          onPageChange={historyPagination.setCurrentPage}
          onPageSizeChange={historyPagination.setPageSize}
          itemLabel="transaksi"
        />
      </div>
    </div>
  );
};
