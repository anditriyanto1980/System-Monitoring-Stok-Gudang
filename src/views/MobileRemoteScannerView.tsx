import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  RemoteScanSession,
  PHONE_CONNECTED_SIGNAL,
  getRemoteScanSession,
  subscribeRemoteScanSession,
  sendRemoteBarcodeEvent,
} from '../services/remoteScannerService';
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
  ArrowLeft,
  Loader2,
  WifiOff,
  Barcode,
  RefreshCw,
} from 'lucide-react';

interface MobileRemoteScannerViewProps {
  initialSessionId?: string;
  initialPin?: string;
  onExitToMainApp: () => void;
}

interface SentLogItem {
  id: string;
  barcode: string;
  time: string;
  status: 'SENT' | 'ERROR';
}

export const MobileRemoteScannerView: React.FC<MobileRemoteScannerViewProps> = ({
  initialSessionId = '',
  initialPin = '',
  onExitToMainApp,
}) => {
  const [sessionIdInput, setSessionIdInput] = useState<string>(initialSessionId.toUpperCase());
  const [pinInput, setPinInput] = useState<string>(initialPin);

  const [session, setSession] = useState<RemoteScanSession | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [manualBarcode, setManualBarcode] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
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
        setConnectError(`Sesi "${formattedId}" tidak ditemukan. Pastikan QR / Kode Sesi pada laptop masih aktif.`);
        return;
      }
      if (found.status !== 'ACTIVE') {
        setConnectError('Sesi scanner di laptop sudah ditutup. Buat sesi baru di laptop lalu scan ulang QR Code.');
        return;
      }
      if (found.pairingToken !== cleanPin) {
        setConnectError('PIN tidak cocok. Periksa 4 digit PIN di layar laptop Anda.');
        return;
      }

      // Send handshake signal so laptop immediately shows "HP Terhubung"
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

  // Auto-connect immediately when opened via QR Code URL parameters
  useEffect(() => {
    if (autoConnectAttemptedRef.current) return;
    if (initialSessionId && initialPin) {
      autoConnectAttemptedRef.current = true;
      connectToSession(initialSessionId, initialPin);
    }
  }, [initialSessionId, initialPin, connectToSession]);

  // Subscribe to real-time updates from host laptop (mode changes, ACK feedback, session close)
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
      () => {
        // Non-fatal snapshot warning
      }
    );
    return () => unsub();
  }, [session?.id]);

  // Send scanned barcode to laptop in real time
  const handleSendBarcode = useCallback(
    async (rawCode: string) => {
      const clean = rawCode.trim();
      if (!clean || !session || session.status !== 'ACTIVE') return;
      if (sendingLockRef.current) return;

      sendingLockRef.current = true;
      setIsSending(true);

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
          ...prev.slice(0, 14),
        ]);
      } catch {
        if (soundEnabled) playScanErrorBeep();
        setSentLog((prev) => [
          { id: `${Date.now()}-${Math.random()}`, barcode: clean, time: timeStr, status: 'ERROR' },
          ...prev.slice(0, 14),
        ]);
      } finally {
        setIsSending(false);
        setTimeout(() => {
          sendingLockRef.current = false;
        }, 350);
      }
    },
    [session, soundEnabled]
  );

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualBarcode.trim()) return;
    handleSendBarcode(manualBarcode);
    setManualBarcode('');
  };

  const isConnectedActive = session && session.status === 'ACTIVE';
  const isSessionClosed = session && session.status === 'CLOSED';

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col">
      {/* Compact Top Bar */}
      <header className="px-4 py-3 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white truncate">Scanner HP ke Laptop</h1>
            <p className="text-[11px] text-slate-400 truncate">
              {isConnectedActive
                ? `Terhubung ke ${session.id}`
                : isSessionClosed
                ? 'Sesi ditutup oleh laptop'
                : 'Hubungkan ke layar kasir laptop'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isConnectedActive && (
            <button
              type="button"
              onClick={() => setSoundEnabled((p) => !p)}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              aria-label="Toggle suara beep"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={onExitToMainApp}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Buka App Penuh</span>
          </button>
        </div>
      </header>

      {/* Main Mobile Workspace */}
      <main className="flex-1 w-full max-w-lg mx-auto p-4 space-y-4">
        {/* STATE 1: Connecting or Pairing Form */}
        {!session && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 mt-4">
            <div className="text-center space-y-1.5">
              <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto">
                <Laptop className="w-6 h-6" />
              </div>
              <h2 className="text-base font-bold text-white">Sambungkan HP ke Laptop</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Masukkan <strong>Kode Sesi</strong> dan <strong>PIN 4 digit</strong> yang tampil di menu <em>Scan Barcode → Hubungkan Scanner HP</em> pada laptop Anda.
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
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Kode Sesi (Contoh: SCAN-4829 atau cukup 4829)
                </label>
                <input
                  type="text"
                  value={sessionIdInput}
                  onChange={(e) => setSessionIdInput(e.target.value.toUpperCase())}
                  placeholder="SCAN-4829"
                  required
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl font-mono text-sm font-bold text-white uppercase focus:outline-hidden focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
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
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl font-mono text-sm font-bold text-white tracking-widest focus:outline-hidden focus:border-blue-500"
                />
              </div>

              <button
                type="submit"
                disabled={connecting}
                className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                {connecting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Menghubungkan...</span>
                  </>
                ) : (
                  <>
                    <Camera className="w-4 h-4" />
                    <span>Hubungkan &amp; Aktifkan Kamera</span>
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* STATE 2: Session Closed by Laptop */}
        {isSessionClosed && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4 mt-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <WifiOff className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-white">Sesi Scanner Ditutup</h2>
              <p className="text-xs text-slate-400">
                Laptop telah menutup sesi <span className="font-mono text-slate-200">{session.id}</span>. Untuk melanjutkan, aktifkan sesi baru di laptop lalu scan QR Code baru.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 justify-center">
              <button
                type="button"
                onClick={() => {
                  setSession(null);
                  setSessionIdInput('');
                  setPinInput('');
                  setConnectError(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sambungkan Sesi Baru</span>
              </button>
              <button
                type="button"
                onClick={onExitToMainApp}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                <span>Kembali ke Aplikasi</span>
              </button>
            </div>
          </div>
        )}

        {/* STATE 3: Live Active Mobile Scanner */}
        {isConnectedActive && (
          <>
            {/* Live Laptop Mode Indicator */}
            <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-400">Mode Aktif di Laptop</p>
                <p className="text-xs font-bold text-white truncate mt-0.5">
                  {session.modeLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCameraActive((p) => !p)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                  cameraActive
                    ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {cameraActive ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                <span>{cameraActive ? 'Jeda Kamera' : 'Nyalakan Kamera'}</span>
              </button>
            </div>

            {/* Live Two-Way Feedback from Laptop */}
            {session.lastScanFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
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

            {/* Camera Viewfinder */}
            {cameraActive ? (
              <CameraBarcodeReader
                isActive={cameraActive}
                onDetected={handleSendBarcode}
                onClose={() => setCameraActive(false)}
              />
            ) : (
              <div className="p-6 rounded-xl bg-slate-900 border border-slate-800 text-center space-y-2.5">
                <CameraOff className="w-7 h-7 text-slate-500 mx-auto" />
                <p className="text-xs text-slate-300">Kamera sedang dijeda.</p>
                <button
                  type="button"
                  onClick={() => setCameraActive(true)}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  Aktifkan Kamera Kembali
                </button>
              </div>
            )}

            {/* Manual Barcode Send Fallback on Phone */}
            <form
              onSubmit={handleManualSubmit}
              className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-2"
            >
              <label className="block text-[11px] font-semibold text-slate-300">
                Ketik Kode Barcode Manual (jika barcode kemasan rusak)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Barcode className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={manualBarcode}
                    onChange={(e) => setManualBarcode(e.target.value)}
                    placeholder="Masukkan angka barcode..."
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl font-mono text-xs text-white focus:outline-hidden focus:border-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!manualBarcode.trim() || isSending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Kirim</span>
                </button>
              </div>
            </form>

            {/* Recent Sent Barcodes Log */}
            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Riwayat Scan Terkirim</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                  {sentLog.length} scan
                </span>
              </div>
              {sentLog.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Arahkan kamera HP ke barcode barang — hasil scan langsung muncul di laptop.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800 max-h-44 overflow-y-auto">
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
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
};
