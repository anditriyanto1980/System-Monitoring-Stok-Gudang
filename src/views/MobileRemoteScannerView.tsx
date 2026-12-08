import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Product } from '../types/inventory';
import {
  BarcodeScanMode,
  assignProductBarcode,
  generateId,
  normalizeBarcode,
  recordBarcodeScanTransaction,
} from '../services/inventoryService';
import {
  RemoteScanSession,
  PHONE_CONNECTED_SIGNAL,
  getRemoteScanSession,
  subscribeRemoteScanSession,
  sendRemoteBarcodeEvent,
} from '../services/remoteScannerService';
import { useAuth } from '../context/AuthContext';
import { getTodayWIB } from '../utils/dateUtils';
import { CameraBarcodeReader } from '../components/CameraBarcodeReader';
import { playScanSuccessBeep, playScanErrorBeep } from '../utils/scannerAudio';
import {
  Smartphone,
  Laptop,
  CheckCircle2,
  AlertCircle,
  Camera,
  CameraOff,
  Send,
  Volume2,
  VolumeX,
  LayoutGrid,
  Loader2,
  WifiOff,
  Barcode,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  Plus,
  Minus,
  LogIn,
  Link2,
} from 'lucide-react';

export interface MobileRemoteScannerViewProps {
  initialSessionId?: string;
  initialPin?: string;
  initialSubMode?: 'STANDALONE' | 'REMOTE';
  products?: Product[];
  isLoadingProducts?: boolean;
  onRefreshData?: () => Promise<void>;
  onExitToMainApp: () => void;
}

interface SentLogItem {
  id: string;
  barcode: string;
  time: string;
  status: 'SENT' | 'ERROR';
}

interface StandaloneLogItem {
  id: string;
  productName: string;
  barcode: string;
  deltaLabel: string;
  balanceAfter: number;
  time: string;
  direction: 'IN' | 'OUT';
}

interface StandaloneFeedback {
  type: 'success' | 'error';
  title: string;
  detail: string;
}

const OUT_MODES: Array<{ id: BarcodeScanMode; label: string }> = [
  { id: 'KELUAR_PENJUALAN', label: 'Penjualan Kasir' },
  { id: 'KELUAR_SHOPEE', label: 'Penjualan Shopee' },
  { id: 'KELUAR_TIKTOK', label: 'Penjualan TikTok' },
  { id: 'KELUAR_NON_PENJUALAN', label: 'Non-Penjualan' },
];

const IN_MODES: Array<{ id: BarcodeScanMode; label: string }> = [
  { id: 'MASUK', label: 'Stok Masuk' },
  { id: 'RETUR', label: 'Retur Masuk' },
];

export const MobileRemoteScannerView: React.FC<MobileRemoteScannerViewProps> = ({
  initialSessionId = '',
  initialPin = '',
  initialSubMode,
  products = [],
  isLoadingProducts = false,
  onRefreshData,
  onExitToMainApp,
}) => {
  const { user, openLoginModal } = useAuth();

  const resolvedInitialTab: 'STANDALONE' | 'REMOTE' =
    initialSessionId || initialSubMode === 'REMOTE' ? 'REMOTE' : 'STANDALONE';

  const [activeTab, setActiveTab] = useState<'STANDALONE' | 'REMOTE'>(resolvedInitialTab);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [cameraActive, setCameraActive] = useState<boolean>(true);

  // Sync active tab when explicitly opened with QR params or Remote shortcut
  useEffect(() => {
    if (initialSessionId || initialSubMode === 'REMOTE') {
      setActiveTab('REMOTE');
    }
  }, [initialSessionId, initialSubMode]);

  // =========================================================================
  // TAB 1: STANDALONE MOBILE HANDHELD SCANNER STATE
  // =========================================================================
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [scanMode, setScanMode] = useState<BarcodeScanMode>('KELUAR_PENJUALAN');
  const [scanQty, setScanQty] = useState<number>(1);
  const [standaloneManualCode, setStandaloneManualCode] = useState<string>('');
  const [isSavingStandalone, setIsSavingStandalone] = useState<boolean>(false);
  const [standaloneFeedback, setStandaloneFeedback] = useState<StandaloneFeedback | null>(null);
  const [standaloneLogs, setStandaloneLogs] = useState<StandaloneLogItem[]>([]);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [bindTargetProductId, setBindTargetProductId] = useState<string>('');
  const [isBinding, setIsBinding] = useState<boolean>(false);

  const standaloneLockRef = useRef<boolean>(false);

  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  const productByBarcode = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => {
      if (p.barcode) {
        map.set(normalizeBarcode(p.barcode).toUpperCase(), p);
      }
      map.set(p.id.trim().toUpperCase(), p);
    });
    return map;
  }, [products]);

  const handleSwitchDirection = (nextDir: 'OUT' | 'IN') => {
    setDirection(nextDir);
    setScanMode(nextDir === 'OUT' ? 'KELUAR_PENJUALAN' : 'MASUK');
    setStandaloneFeedback(null);
    setUnknownBarcode(null);
  };

  const handleStandaloneScan = useCallback(
    async (rawCode: string, method: 'SCAN' | 'MANUAL' = 'SCAN') => {
      const clean = normalizeBarcode(rawCode);
      if (!clean || standaloneLockRef.current) return;

      if (!user) {
        if (soundEnabled) playScanErrorBeep();
        setStandaloneFeedback({
          type: 'error',
          title: 'Login Google Diperlukan',
          detail: 'Masuk dengan akun Google untuk menyimpan perubahan stok langsung dari HP.',
        });
        openLoginModal();
        return;
      }

      const upper = clean.toUpperCase();
      let matched = productByBarcode.get(upper);
      if (!matched) {
        const lower = rawCode.trim().toLowerCase();
        matched = activeProducts.find((p) => p.name.toLowerCase() === lower);
      }

      if (!matched) {
        if (soundEnabled) playScanErrorBeep();
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([40, 40, 40]);
        }
        setUnknownBarcode(clean);
        setBindTargetProductId('');
        setStandaloneFeedback({
          type: 'error',
          title: `Barcode "${clean}" Belum Terdaftar`,
          detail: 'Pilih nama barang di bawah untuk menghubungkan barcode ini, atau cek Master Barang.',
        });
        return;
      }

      if (!matched.isActive) {
        if (soundEnabled) playScanErrorBeep();
        setStandaloneFeedback({
          type: 'error',
          title: `"${matched.name}" Nonaktif`,
          detail: 'Barang ini sedang berstatus nonaktif di Master Barang.',
        });
        return;
      }

      const qty = Math.max(1, Math.round(scanQty));
      if (direction === 'OUT' && matched.currentStock < qty) {
        if (soundEnabled) playScanErrorBeep();
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([60, 40, 60]);
        }
        setUnknownBarcode(null);
        setStandaloneFeedback({
          type: 'error',
          title: `Stok "${matched.name}" Tidak Cukup`,
          detail: `Sisa stok saat ini ${matched.currentStock} unit (butuh ${qty} unit).`,
        });
        return;
      }

      standaloneLockRef.current = true;
      setIsSavingStandalone(true);
      setUnknownBarcode(null);

      try {
        const refNo = generateId(direction === 'OUT' ? 'HP-OUT' : 'HP-IN');
        await recordBarcodeScanTransaction({
          mode: scanMode,
          date: getTodayWIB(),
          referenceNo: refNo,
          notes: 'Scan via HP',
          items: [{ productId: matched.id, qty, inputMethod: method }],
          userEmail: user.email || 'Scanner HP',
        });

        const balanceAfter =
          direction === 'IN' ? matched.currentStock + qty : matched.currentStock - qty;

        if (soundEnabled) playScanSuccessBeep();
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(55);
        }

        const timeStr = new Intl.DateTimeFormat('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date());

        setStandaloneFeedback({
          type: 'success',
          title: matched.name,
          detail: `${direction === 'IN' ? `+${qty}` : `-${qty}`} unit berhasil · Sisa stok: ${balanceAfter.toLocaleString()} unit`,
        });

        setStandaloneLogs((prev) => [
          {
            id: `${Date.now()}-${Math.random()}`,
            productName: matched!.name,
            barcode: clean,
            deltaLabel: `${direction === 'IN' ? '+' : '-'}${qty}`,
            balanceAfter,
            time: timeStr,
            direction,
          },
          ...prev.slice(0, 4),
        ]);

        // Reset qty back to 1 after each successful scan for rapid single-unit scanning
        setScanQty(1);
        if (onRefreshData) {
          await onRefreshData();
        }
      } catch (err: any) {
        if (soundEnabled) playScanErrorBeep();
        setStandaloneFeedback({
          type: 'error',
          title: 'Gagal Menyimpan Stok',
          detail: err?.message || 'Periksa koneksi internet Anda lalu coba lagi.',
        });
      } finally {
        setIsSavingStandalone(false);
        setTimeout(() => {
          standaloneLockRef.current = false;
        }, 400);
      }
    },
    [
      user,
      soundEnabled,
      openLoginModal,
      productByBarcode,
      activeProducts,
      scanQty,
      direction,
      scanMode,
      onRefreshData,
    ]
  );

  const handleBindAndProcess = async () => {
    if (!unknownBarcode || !bindTargetProductId || !user) return;
    setIsBinding(true);
    try {
      await assignProductBarcode(bindTargetProductId, unknownBarcode);
      if (onRefreshData) {
        await onRefreshData();
      }
      const targetProd = products.find((p) => p.id === bindTargetProductId);
      setUnknownBarcode(null);
      setBindTargetProductId('');
      if (soundEnabled) playScanSuccessBeep();
      setStandaloneFeedback({
        type: 'success',
        title: `Barcode Terhubung ke ${targetProd?.name || 'Barang'}`,
        detail: `Kode ${unknownBarcode} berhasil disimpan. Scan ulang barang untuk memproses stok.`,
      });
    } catch (err: any) {
      if (soundEnabled) playScanErrorBeep();
      setStandaloneFeedback({
        type: 'error',
        title: 'Gagal Menghubungkan Barcode',
        detail: err?.message || 'Terjadi kesalahan saat menyimpan barcode.',
      });
    } finally {
      setIsBinding(false);
    }
  };

  // =========================================================================
  // TAB 2: REMOTE SCANNER TO LAPTOP STATE
  // =========================================================================
  const [sessionIdInput, setSessionIdInput] = useState<string>(initialSessionId.toUpperCase());
  const [pinInput, setPinInput] = useState<string>(initialPin);
  const [session, setSession] = useState<RemoteScanSession | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [manualRemoteBarcode, setManualRemoteBarcode] = useState<string>('');
  const [isSendingRemote, setIsSendingRemote] = useState<boolean>(false);
  const [sentLog, setSentLog] = useState<SentLogItem[]>([]);

  const autoConnectAttemptedRef = useRef<boolean>(false);
  const sendingLockRef = useRef<boolean>(false);

  const connectToSession = useCallback(async (rawSessionId: string, rawPin: string) => {
    const formattedId = rawSessionId.trim().toUpperCase().startsWith('SCAN-')
      ? rawSessionId.trim().toUpperCase()
      : /^\d{4}$/.test(rawSessionId.trim())
      ? `SCAN-${rawSessionId.trim()}`
      : rawSessionId.trim().toUpperCase();
    const cleanPin = rawPin.trim();

    if (!formattedId || !cleanPin) {
      setConnectError('Masukkan Kode Sesi dan PIN 4 digit dari layar laptop.');
      return;
    }

    setConnecting(true);
    setConnectError(null);

    try {
      const found = await getRemoteScanSession(formattedId);
      if (!found) {
        setConnectError(`Sesi "${formattedId}" tidak ditemukan. Pastikan QR / Kode Sesi di laptop aktif.`);
        return;
      }
      if (found.status !== 'ACTIVE') {
        setConnectError('Sesi scanner di laptop sudah ditutup. Buat sesi baru di laptop.');
        return;
      }
      if (found.pairingToken !== cleanPin) {
        setConnectError('PIN tidak cocok. Periksa 4 digit PIN di layar laptop Anda.');
        return;
      }

      await sendRemoteBarcodeEvent({
        sessionId: found.id,
        pairingToken: cleanPin,
        sessionOwnerUid: found.ownerUid,
        barcode: PHONE_CONNECTED_SIGNAL,
        deviceLabel: /iPhone|iPad/i.test(navigator.userAgent)
          ? 'Kamera iPhone'
          : /Android/i.test(navigator.userAgent)
          ? 'Kamera HP Android'
          : 'Kamera Perangkat Remote',
      });

      setSession(found);
      setSessionIdInput(found.id);
      setPinInput(cleanPin);
      setCameraActive(true);
    } catch (err: any) {
      setConnectError(
        err?.message || 'Gagal terhubung ke laptop. Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      setConnecting(false);
    }
  }, []);

  useEffect(() => {
    if (autoConnectAttemptedRef.current) return;
    if (initialSessionId && initialPin) {
      autoConnectAttemptedRef.current = true;
      connectToSession(initialSessionId, initialPin);
    }
  }, [initialSessionId, initialPin, connectToSession]);

  useEffect(() => {
    if (!session?.id) return;
    const unsub = subscribeRemoteScanSession(
      session.id,
      (updated) => {
        if (!updated) {
          setSession((prev) => (prev ? { ...prev, status: 'CLOSED' } : null));
          setCameraActive(false);
          return;
        }
        setSession(updated);
        if (updated.status === 'CLOSED') {
          setCameraActive(false);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [session?.id]);

  const handleSendBarcodeRemote = useCallback(
    async (rawCode: string) => {
      const clean = rawCode.trim();
      if (!clean || !session || session.status !== 'ACTIVE') return;
      if (sendingLockRef.current) return;

      sendingLockRef.current = true;
      setIsSendingRemote(true);

      const timeStr = new Intl.DateTimeFormat('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date());

      try {
        await sendRemoteBarcodeEvent({
          sessionId: session.id,
          pairingToken: session.pairingToken,
          sessionOwnerUid: session.ownerUid,
          barcode: clean,
          deviceLabel: /iPhone|iPad/i.test(navigator.userAgent)
            ? 'Kamera iPhone'
            : /Android/i.test(navigator.userAgent)
            ? 'Kamera HP Android'
            : 'Scanner Remote',
        });

        if (soundEnabled) playScanSuccessBeep();
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(55);
        }

        setSentLog((prev) => [
          { id: `${Date.now()}-${Math.random()}`, barcode: clean, time: timeStr, status: 'SENT' },
          ...prev.slice(0, 7),
        ]);
      } catch {
        if (soundEnabled) playScanErrorBeep();
        setSentLog((prev) => [
          { id: `${Date.now()}-${Math.random()}`, barcode: clean, time: timeStr, status: 'ERROR' },
          ...prev.slice(0, 7),
        ]);
      } finally {
        setIsSendingRemote(false);
        setTimeout(() => {
          sendingLockRef.current = false;
        }, 350);
      }
    },
    [session, soundEnabled]
  );

  const isRemoteConnected = Boolean(session && session.status === 'ACTIVE');
  const isRemoteClosed = Boolean(session && session.status === 'CLOSED');

  const handleCameraDetected = useCallback(
    (code: string) => {
      if (activeTab === 'REMOTE') {
        handleSendBarcodeRemote(code);
      } else {
        handleStandaloneScan(code, 'SCAN');
      }
    },
    [activeTab, handleSendBarcodeRemote, handleStandaloneScan]
  );

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col">
      {/* Compact Sticky Mobile Top Bar (56px) */}
      <header className="sticky top-0 z-30 h-14 px-3.5 bg-slate-900/95 backdrop-blur-md border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white truncate">
              {activeTab === 'REMOTE' && isRemoteConnected
                ? `Laptop: ${session?.id}`
                : 'Scanner Stok HP'}
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              {activeTab === 'REMOTE'
                ? isRemoteConnected
                  ? 'Terhubung real-time'
                  : 'Mode Scanner ke Laptop'
                : 'Mode Fokus Kasir & Gudang'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setSoundEnabled((p) => !p)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
            aria-label="Toggle suara beep"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onExitToMainApp}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Menu Lengkap</span>
          </button>
        </div>
      </header>

      {/* Main Focused Mobile Workspace */}
      <main className="flex-1 w-full max-w-lg mx-auto p-3.5 space-y-3 pb-8">
        {/* Segmented Mode Switcher: Scan Mandiri vs Sambung ke Laptop */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-900 border border-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setActiveTab('STANDALONE');
              setCameraActive(true);
            }}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'STANDALONE'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Barcode className="w-4 h-4 shrink-0" />
            <span>Scan Mandiri</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('REMOTE');
              if (isRemoteConnected) setCameraActive(true);
            }}
            className={`min-h-[44px] flex items-center justify-center gap-1.5 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'REMOTE'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Laptop className="w-4 h-4 shrink-0" />
            <span>Sambung ke Laptop</span>
          </button>
        </div>

        {/* ================================================================ */}
        {/* MODE 1: STANDALONE SIMPLE MOBILE SCANNER (IN / OUT)              */}
        {/* ================================================================ */}
        {activeTab === 'STANDALONE' && (
          <>
            {/* Direction Toggle: Barang Keluar (-) / Barang Masuk (+) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSwitchDirection('OUT')}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  direction === 'OUT'
                    ? 'bg-rose-600 border-rose-500 text-white shadow-md shadow-rose-950/50'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <ArrowUpRight className="w-4 h-4 shrink-0" />
                <span>Barang Keluar (-)</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchDirection('IN')}
                className={`min-h-[48px] flex items-center justify-center gap-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  direction === 'IN'
                    ? 'bg-emerald-600 border-emerald-500 text-white shadow-md shadow-emerald-950/50'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4 shrink-0" />
                <span>Barang Masuk (+)</span>
              </button>
            </div>

            {/* Compact 1-Row Status & Qty Stepper */}
            <div className="flex items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-xl p-2">
              <select
                value={scanMode}
                onChange={(e) => setScanMode(e.target.value as BarcodeScanMode)}
                className="flex-1 min-w-0 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg px-2.5 text-xs font-semibold text-white focus:outline-hidden focus:border-blue-500"
                aria-label="Pilih status transaksi"
              >
                {(direction === 'OUT' ? OUT_MODES : IN_MODES).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 shrink-0 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setScanQty((q) => Math.max(1, q - 1))}
                  className="w-9 h-9 flex items-center justify-center rounded-md bg-slate-900 hover:bg-slate-800 text-slate-200 cursor-pointer"
                  aria-label="Kurangi jumlah per scan"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-9 text-center font-mono tabular-nums text-xs font-bold text-white">
                  {scanQty}x
                </span>
                <button
                  type="button"
                  onClick={() => setScanQty((q) => Math.min(999, q + 1))}
                  className="w-9 h-9 flex items-center justify-center rounded-md bg-slate-900 hover:bg-slate-800 text-slate-200 cursor-pointer"
                  aria-label="Tambah jumlah per scan"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Auth Reminder if Not Signed In */}
            {!user && (
              <div className="p-3 rounded-xl bg-amber-950/60 border border-amber-800/70 flex items-center justify-between gap-3">
                <p className="text-[11px] text-amber-200 leading-snug">
                  Login Google untuk simpan stok langsung, atau pakai tab{' '}
                  <strong>Sambung ke Laptop</strong>.
                </p>
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Login</span>
                </button>
              </div>
            )}

            {/* Instant Feedback Banner */}
            {standaloneFeedback && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  standaloneFeedback.type === 'success'
                    ? 'bg-emerald-950/80 border-emerald-700/80 text-emerald-100'
                    : 'bg-rose-950/80 border-rose-700/80 text-rose-100'
                }`}
              >
                {standaloneFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold leading-snug truncate">{standaloneFeedback.title}</p>
                  <p className="text-[11px] opacity-90 mt-0.5 leading-snug">
                    {standaloneFeedback.detail}
                  </p>
                </div>
              </div>
            )}

            {/* Quick Bind Unrecognized Barcode */}
            {unknownBarcode && user && (
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 space-y-2">
                <p className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-blue-400" />
                  <span>Hubungkan kode {unknownBarcode} ke barang:</span>
                </p>
                <div className="flex gap-2">
                  <select
                    value={bindTargetProductId}
                    onChange={(e) => setBindTargetProductId(e.target.value)}
                    className="flex-1 min-w-0 min-h-[40px] bg-slate-950 border border-slate-700 rounded-lg px-2.5 text-xs text-white focus:outline-hidden"
                  >
                    <option value="">-- Pilih Barang --</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Stok: {p.currentStock})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!bindTargetProductId || isBinding}
                    onClick={handleBindAndProcess}
                    className="min-h-[40px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {isBinding ? 'Menyimpan...' : 'Simpan'}
                  </button>
                </div>
              </div>
            )}

            {/* Hero Camera Viewfinder */}
            {cameraActive ? (
              <CameraBarcodeReader
                isActive={cameraActive}
                onDetected={handleCameraDetected}
                onClose={() => setCameraActive(false)}
                mobileFocused={true}
              />
            ) : (
              <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center space-y-3">
                <CameraOff className="w-8 h-8 text-slate-500 mx-auto" />
                <p className="text-xs text-slate-300">Kamera dijeda untuk menghemat baterai.</p>
                <button
                  type="button"
                  onClick={() => setCameraActive(true)}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Aktifkan Kamera</span>
                </button>
              </div>
            )}

            {/* Compact 1-Line Manual Barcode Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!standaloneManualCode.trim()) return;
                handleStandaloneScan(standaloneManualCode, 'MANUAL');
                setStandaloneManualCode('');
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={standaloneManualCode}
                  onChange={(e) => setStandaloneManualCode(e.target.value)}
                  placeholder="Ketik barcode manual jika buram..."
                  className="w-full min-h-[44px] pl-9 pr-3 bg-slate-900 border border-slate-800 rounded-xl font-mono text-xs text-white focus:outline-hidden focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={!standaloneManualCode.trim() || isSavingStandalone}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                {isSavingStandalone ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Proses</span>
              </button>
            </form>

            {/* Compact Recent Scans (max 5 items) */}
            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">Scan Terakhir di HP</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                  {isLoadingProducts && products.length === 0
                    ? 'Memuat barang...'
                    : `${activeProducts.length} barang siap`}
                </span>
              </div>
              {standaloneLogs.length === 0 ? (
                <p className="py-4 px-3 text-center text-[11px] text-slate-500">
                  Arahkan kamera ke barcode barang. Setiap scan otomatis memperbarui stok.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800">
                  {standaloneLogs.map((item) => (
                    <li
                      key={item.id}
                      className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{item.productName}</p>
                        <p className="text-[11px] text-slate-400 font-mono">
                          {item.barcode} · Sisa {item.balanceAfter.toLocaleString()}
                        </p>
                      </div>
                      <span
                        className={`font-mono tabular-nums text-xs font-bold shrink-0 ${
                          item.direction === 'IN' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {item.deltaLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {/* ================================================================ */}
        {/* MODE 2: REMOTE SCANNER TO LAPTOP (QR / CODE + PIN)               */}
        {/* ================================================================ */}
        {activeTab === 'REMOTE' && (
          <>
            {!session && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3.5">
                <div className="text-center space-y-1">
                  <div className="w-11 h-11 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto">
                    <Laptop className="w-5 h-5" />
                  </div>
                  <h2 className="text-sm font-bold text-white">Sambungkan HP ke Laptop</h2>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Scan QR dari menu <em>Scan Barcode → Hubungkan Scanner HP</em> di laptop, atau masukkan Kode Sesi &amp; PIN di bawah.
                  </p>
                </div>

                {connectError && (
                  <div className="p-3 rounded-xl bg-rose-950/70 border border-rose-800 text-rose-200 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{connectError}</span>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    connectToSession(sessionIdInput, pinInput);
                  }}
                  className="space-y-3"
                >
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Kode Sesi
                      </label>
                      <input
                        type="text"
                        value={sessionIdInput}
                        onChange={(e) => setSessionIdInput(e.target.value.toUpperCase())}
                        placeholder="SCAN-4829"
                        required
                        className="w-full min-h-[44px] px-3 bg-slate-950 border border-slate-700 rounded-xl font-mono text-sm font-bold text-white uppercase focus:outline-hidden focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        PIN 4 Digit
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="1234"
                        required
                        className="w-full min-h-[44px] px-3 bg-slate-950 border border-slate-700 rounded-xl font-mono text-sm font-bold text-white tracking-widest focus:outline-hidden focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={connecting}
                    className="w-full min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {connecting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Menghubungkan...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-4 h-4" />
                        <span>Hubungkan &amp; Scan ke Laptop</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            )}

            {isRemoteClosed && session && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-center space-y-3">
                <WifiOff className="w-9 h-9 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-white">Sesi Laptop Ditutup</h2>
                  <p className="text-xs text-slate-400">
                    Sesi <span className="font-mono text-slate-200">{session.id}</span> telah ditutup oleh laptop.
                  </p>
                </div>
                <div className="flex gap-2 justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setSession(null);
                      setSessionIdInput('');
                      setPinInput('');
                      setConnectError(null);
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Sesi Baru</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSession(null);
                      setActiveTab('STANDALONE');
                      setCameraActive(true);
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    <span>Scan Mandiri</span>
                  </button>
                </div>
              </div>
            )}

            {isRemoteConnected && session && (
              <>
                <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-400">Mode Aktif di Laptop</p>
                    <p className="text-xs font-bold text-white truncate mt-0.5">
                      {session.modeLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCameraActive((p) => !p)}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                      cameraActive
                        ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                    }`}
                  >
                    {cameraActive ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                    <span>{cameraActive ? 'Jeda' : 'Kamera'}</span>
                  </button>
                </div>

                {session.lastScanFeedback && (
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                      session.lastScanStatus === 'SUCCESS'
                        ? 'bg-emerald-950/80 border-emerald-700/70 text-emerald-100'
                        : session.lastScanStatus === 'ERROR'
                        ? 'bg-rose-950/80 border-rose-700/70 text-rose-100'
                        : 'bg-slate-900 border-slate-700 text-slate-200'
                    }`}
                  >
                    {session.lastScanStatus === 'SUCCESS' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] opacity-80">Respon Laptop:</p>
                      <p className="font-bold leading-snug mt-0.5">{session.lastScanFeedback}</p>
                    </div>
                  </div>
                )}

                {cameraActive ? (
                  <CameraBarcodeReader
                    isActive={cameraActive}
                    onDetected={handleCameraDetected}
                    onClose={() => setCameraActive(false)}
                    mobileFocused={true}
                  />
                ) : (
                  <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center space-y-2.5">
                    <CameraOff className="w-7 h-7 text-slate-500 mx-auto" />
                    <p className="text-xs text-slate-300">Kamera sedang dijeda.</p>
                    <button
                      type="button"
                      onClick={() => setCameraActive(true)}
                      className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Aktifkan Kamera Kembali
                    </button>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!manualRemoteBarcode.trim()) return;
                    handleSendBarcodeRemote(manualRemoteBarcode);
                    setManualRemoteBarcode('');
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <Barcode className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={manualRemoteBarcode}
                      onChange={(e) => setManualRemoteBarcode(e.target.value)}
                      placeholder="Ketik barcode kirim ke laptop..."
                      className="w-full min-h-[44px] pl-9 pr-3 bg-slate-900 border border-slate-800 rounded-xl font-mono text-xs text-white focus:outline-hidden focus:border-blue-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!manualRemoteBarcode.trim() || isSendingRemote}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Kirim</span>
                  </button>
                </form>

                {sentLog.length > 0 && (
                  <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-300">Riwayat Terkirim ke Laptop</span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {sentLog.length} scan
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-800 max-h-36 overflow-y-auto">
                      {sentLog.map((item) => (
                        <li
                          key={item.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-mono font-semibold text-white truncate">
                            {item.barcode}
                          </span>
                          <span className="flex items-center gap-2 shrink-0 text-[11px]">
                            <span className="font-mono tabular-nums text-slate-400">{item.time}</span>
                            <span
                              className={
                                item.status === 'SENT'
                                  ? 'text-emerald-400 font-semibold'
                                  : 'text-rose-400 font-semibold'
                              }
                            >
                              {item.status === 'SENT' ? 'Terkirim' : 'Gagal'}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
};
