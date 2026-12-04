import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, CameraOff, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';

interface CameraBarcodeReaderProps {
  isActive: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.QR_CODE,
];

export const CameraBarcodeReader: React.FC<CameraBarcodeReaderProps> = ({
  isActive,
  onDetected,
  onClose,
}) => {
  const readerElementId = useRef(`barcode-cam-${Math.random().toString(36).slice(2, 8)}`).current;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const onDetectedRef = useRef(onDetected);
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });

  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [status, setStatus] = useState<'IDLE' | 'STARTING' | 'RUNNING' | 'ERROR'>('IDLE');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [lastFlashCode, setLastFlashCode] = useState<string | null>(null);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  // Helper to safely stop and clear Html5Qrcode instance
  const stopScanner = async () => {
    const instance = scannerRef.current;
    if (!instance) return;
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop errors during teardown
    }
    try {
      instance.clear();
    } catch {
      // Ignore clear errors
    }
    scannerRef.current = null;
  };

  useEffect(() => {
    if (!isActive) {
      stopScanner();
      setStatus('IDLE');
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      setStatus('STARTING');
      setErrorMsg('');

      await stopScanner();
      if (cancelled) return;

      try {
        const instance = new Html5Qrcode(readerElementId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
        scannerRef.current = instance;

        const config = {
          fps: 12,
          qrbox: { width: 260, height: 140 },
          aspectRatio: 1.777,
        };

        const handleSuccess = (decodedText: string) => {
          const clean = decodedText.trim();
          if (!clean) return;
          const now = Date.now();
          // Cooldown 1.3s to prevent accidental rapid duplicate reads of same barcode
          if (
            lastScanRef.current.code === clean &&
            now - lastScanRef.current.time < 1300
          ) {
            return;
          }
          // Global micro-cooldown 450ms between any two camera reads
          if (now - lastScanRef.current.time < 450) {
            return;
          }

          lastScanRef.current = { code: clean, time: now };
          setLastFlashCode(clean);
          setTimeout(() => setLastFlashCode((prev) => (prev === clean ? null : prev)), 900);
          onDetectedRef.current(clean);
        };

        const handleScanError = () => {
          // Silent: normal frame without a barcode
        };

        // Enumerate cameras for camera switcher
        try {
          const deviceList = await Html5Qrcode.getCameras();
          if (!cancelled && deviceList && deviceList.length > 0) {
            setCameras(deviceList.map((d) => ({ id: d.id, label: d.label || 'Kamera' })));
          }
        } catch {
          // Fallback to facingMode constraints directly
        }

        if (cancelled) {
          await stopScanner();
          return;
        }

        if (selectedCameraId) {
          await instance.start(selectedCameraId, config, handleSuccess, handleScanError);
        } else {
          try {
            await instance.start(
              { facingMode: 'environment' },
              config,
              handleSuccess,
              handleScanError
            );
          } catch {
            // Fallback for desktop webcams without rear camera
            const deviceList = await Html5Qrcode.getCameras();
            if (!deviceList || deviceList.length === 0) {
              throw new Error('Tidak ditemukan perangkat kamera yang aktif pada perangkat ini.');
            }
            const firstId = deviceList[0].id;
            setSelectedCameraId(firstId);
            await instance.start(firstId, config, handleSuccess, handleScanError);
          }
        }

        if (!cancelled) {
          setStatus('RUNNING');
        }
      } catch (err: any) {
        if (!cancelled) {
          setStatus('ERROR');
          const raw = err?.message || String(err || '');
          if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('notallowed')) {
            setErrorMsg(
              'Izin kamera ditolak oleh browser. Izinkan akses kamera pada browser atau gunakan scanner USB/input manual.'
            );
          } else {
            setErrorMsg(
              'Kamera tidak dapat diakses. Anda tetap dapat menggunakan alat scanner barcode USB/Bluetooth atau input manual di bawah.'
            );
          }
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopScanner();
    };
  }, [isActive, selectedCameraId, readerElementId]);

  if (!isActive) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-950 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Camera className="w-4 h-4 text-blue-400 shrink-0" />
          <span>Pemindai Kamera Langsung</span>
          {status === 'RUNNING' && (
            <span className="text-[11px] font-normal text-emerald-400">· Siap Scan</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {cameras.length > 1 && (
            <select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="text-[11px] bg-slate-800 border border-slate-700 text-slate-200 rounded-lg px-2 py-1 focus:outline-hidden max-w-[160px] truncate"
              aria-label="Pilih Kamera"
            >
              <option value="">Kamera Belakang (Auto)</option>
              {cameras.map((cam, idx) => (
                <option key={cam.id} value={cam.id}>
                  {cam.label || `Kamera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <CameraOff className="w-3.5 h-3.5" />
            <span>Tutup Kamera</span>
          </button>
        </div>
      </div>

      <div className="relative min-h-[220px] flex items-center justify-center bg-slate-950">
        <div id={readerElementId} className="w-full" />

        {status === 'STARTING' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-slate-300 gap-2 text-xs">
            <RefreshCw className="w-5 h-5 animate-spin text-blue-400" />
            <span>Mengaktifkan kamera...</span>
          </div>
        )}

        {status === 'ERROR' && (
          <div className="p-6 text-center max-w-sm space-y-2.5">
            <AlertCircle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-xs font-semibold text-white">Kamera Tidak Tersedia</p>
            <p className="text-[11px] text-slate-300 leading-relaxed">{errorMsg}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Gunakan Input Manual / USB Scanner
            </button>
          </div>
        )}

        {lastFlashCode && status === 'RUNNING' && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-emerald-600/95 text-white text-xs font-mono font-bold shadow-lg flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Terbaca: {lastFlashCode}</span>
          </div>
        )}
      </div>
    </div>
  );
};
