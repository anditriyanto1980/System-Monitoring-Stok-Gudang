import React, { useEffect, useRef, useState, useCallback } from 'react';
import Quagga from '@ericblade/quagga2';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ZoomIn,
  Contrast,
  ImageUp,
  FlipHorizontal2,
} from 'lucide-react';

interface CameraBarcodeReaderProps {
  isActive: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
  mobileFocused?: boolean;
}

const SUPPORTED_HTML5_FORMATS = [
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

const NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'qr_code',
];

const QUAGGA_READERS = [
  'ean_reader',
  'ean_8_reader',
  'code_128_reader',
  'upc_reader',
  'upc_e_reader',
  'code_39_reader',
];

// Validate Quagga2 1D read confidence to avoid random noisy false positives on webcams
function getQuaggaAverageError(result: any): number {
  const decodedCodes = result?.codeResult?.decodedCodes;
  if (!Array.isArray(decodedCodes)) return 1;
  const errors = decodedCodes
    .map((c: any) => c?.error)
    .filter((e: any): e is number => typeof e === 'number' && Number.isFinite(e));
  if (errors.length === 0) return 0.5;
  return errors.reduce((sum: number, val: number) => sum + val, 0) / errors.length;
}

function decodeCanvasWithQuagga(dataUrl: string): Promise<{ code: string; error: number } | null> {
  return new Promise((resolve) => {
    try {
      Quagga.decodeSingle(
        {
          src: dataUrl,
          numOfWorkers: 0,
          locate: true,
          locator: {
            patchSize: 'medium',
            halfSample: false,
          },
          decoder: {
            readers: QUAGGA_READERS as any,
          },
        },
        (result: any) => {
          const code = result?.codeResult?.code;
          if (typeof code === 'string' && code.trim().length >= 4) {
            resolve({
              code: code.trim(),
              error: getQuaggaAverageError(result),
            });
          } else {
            resolve(null);
          }
        }
      );
    } catch {
      resolve(null);
    }
  });
}

export const CameraBarcodeReader: React.FC<CameraBarcodeReaderProps> = ({
  isActive,
  onDetected,
  onClose,
  mobileFocused = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onDetectedRef = useRef(onDetected);

  const lastEmitRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const consensusRef = useRef<{ code: string; count: number; time: number }>({
    code: '',
    count: 0,
    time: 0,
  });

  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [status, setStatus] = useState<'IDLE' | 'STARTING' | 'RUNNING' | 'ERROR'>('IDLE');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [lastFlashCode, setLastFlashCode] = useState<string | null>(null);
  const [videoRes, setVideoRes] = useState<string>('');
  const [zoom, setZoom] = useState<1 | 1.5 | 2>(mobileFocused ? 1 : 1.5);
  const [highContrast, setHighContrast] = useState<boolean>(true);
  const [mirrored, setMirrored] = useState<boolean>(false);
  const [isScanningFile, setIsScanningFile] = useState<boolean>(false);
  const [fileFeedback, setFileFeedback] = useState<string | null>(null);

  const zoomRef = useRef<1 | 1.5 | 2>(zoom);
  const highContrastRef = useRef<boolean>(highContrast);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    highContrastRef.current = highContrast;
  }, [highContrast]);

  const emitDetectedCode = useCallback((rawCode: string) => {
    const clean = rawCode.trim();
    if (!clean) return;
    const now = Date.now();
    // Prevent duplicate rapid triggers of same barcode (1.4s cooldown)
    if (lastEmitRef.current.code === clean && now - lastEmitRef.current.time < 1400) {
      return;
    }
    if (now - lastEmitRef.current.time < 450) {
      return;
    }

    lastEmitRef.current = { code: clean, time: now };
    consensusRef.current = { code: '', count: 0, time: 0 };
    setLastFlashCode(clean);
    setTimeout(() => setLastFlashCode((prev) => (prev === clean ? null : prev)), 1100);
    onDetectedRef.current(clean);
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore teardown errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Start camera stream and real-time multi-engine decode loop
  useEffect(() => {
    if (!isActive) {
      stopStream();
      setStatus('IDLE');
      setVideoRes('');
      return;
    }

    let cancelled = false;
    let loopTimer: ReturnType<typeof setTimeout> | null = null;
    let nativeDetector: any = null;

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const DetectorCtor = (window as any).BarcodeDetector;
        nativeDetector = new DetectorCtor({ formats: NATIVE_FORMATS });
      } catch {
        try {
          const DetectorCtor = (window as any).BarcodeDetector;
          nativeDetector = new DetectorCtor();
        } catch {
          nativeDetector = null;
        }
      }
    }

    const startCameraAndLoop = async () => {
      setStatus('STARTING');
      setErrorMsg('');
      setFileFeedback(null);
      stopStream();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('ERROR');
        setErrorMsg(
          'Browser tidak mendukung akses kamera. Gunakan scanner USB/Bluetooth, tombol Scan dari Foto, atau Input Manual.'
        );
        return;
      }

      try {
        // Request HD video so 1D vertical barcode bars stay crisp even on laptop webcams
        const videoConstraints: MediaTrackConstraints = selectedCameraId
          ? {
              deviceId: { exact: selectedCameraId },
              width: { ideal: 1920, min: 640 },
              height: { ideal: 1080, min: 480 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920, min: 640 },
              height: { ideal: 1080, min: 480 },
            };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        } catch {
          // Fallback to basic constraints for older laptop webcams
          stream = await navigator.mediaDevices.getUserMedia({
            video: selectedCameraId ? { deviceId: { exact: selectedCameraId } } : true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;

        // Try enabling continuous autofocus if supported by camera driver
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.applyConstraints === 'function') {
          try {
            const caps = typeof track.getCapabilities === 'function' ? (track.getCapabilities() as any) : null;
            if (caps?.focusMode && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] });
            }
          } catch {
            // Laptop fixed-focus webcams ignore autofocus constraints cleanly
          }
        }

        // Enumerate cameras now that permission is granted (labels are populated)
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices
            .filter((d) => d.kind === 'videoinput')
            .map((d, idx) => ({
              id: d.deviceId,
              label: d.label || `Kamera ${idx + 1}`,
            }));
          if (!cancelled && videoInputs.length > 0) {
            setCameras(videoInputs);
          }
        } catch {
          // Ignore enumerate errors
        }

        const videoEl = videoRef.current;
        if (!videoEl || cancelled) return;

        videoEl.srcObject = stream;
        await videoEl.play();

        if (cancelled) return;

        const w = videoEl.videoWidth || 1280;
        const h = videoEl.videoHeight || 720;
        setVideoRes(`${w}×${h}`);
        setStatus('RUNNING');

        // Prepare reusable offscreen canvas for cropped & enhanced barcode decoding
        if (!canvasRef.current) {
          canvasRef.current = document.createElement('canvas');
        }

        const scanTick = async () => {
          if (cancelled) return;
          const v = videoRef.current;
          const canvas = canvasRef.current;

          if (v && canvas && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            try {
              const vw = v.videoWidth;
              const vh = v.videoHeight;
              const currentZoom = zoomRef.current;

              // Crop wide horizontal strip centered in viewport (preserves 1D barcode left/right quiet zones)
              const cropW = Math.round((vw * 0.88) / currentZoom);
              const cropH = Math.round((vh * 0.56) / currentZoom);
              const sx = Math.max(0, Math.round((vw - cropW) / 2));
              const sy = Math.max(0, Math.round((vh - cropH) / 2));

              // Keep canvas crisp (up to 960px wide) for thin 1D bars
              const targetW = Math.min(960, Math.max(640, cropW));
              const targetH = Math.round((cropH / cropW) * targetW);

              if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
              }

              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.filter = highContrastRef.current
                  ? 'grayscale(1) contrast(1.45) brightness(1.06)'
                  : 'none';
                ctx.drawImage(v, sx, sy, cropW, cropH, 0, 0, targetW, targetH);
                ctx.filter = 'none';

                let foundCode: string | null = null;

                // 1. Native hardware BarcodeDetector (Chrome/Edge/Android/macOS) — fastest & highest accuracy
                if (nativeDetector) {
                  try {
                    const detected = await nativeDetector.detect(canvas);
                    if (Array.isArray(detected) && detected.length > 0 && detected[0]?.rawValue) {
                      foundCode = String(detected[0].rawValue).trim();
                    }
                  } catch {
                    // Fall through to Quagga2
                  }
                }

                // 2. Quagga2 1D Barcode Engine — purpose-built for blurry/fixed-focus laptop webcams
                if (!foundCode) {
                  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                  const qRes = await decodeCanvasWithQuagga(dataUrl);
                  if (qRes && qRes.code) {
                    const now = Date.now();
                    if (qRes.error <= 0.08) {
                      // High-confidence checksum-verified read
                      foundCode = qRes.code;
                    } else if (qRes.error <= 0.17) {
                      // Require 2 agreeing reads within 1.2s to eliminate webcam noise
                      if (
                        consensusRef.current.code === qRes.code &&
                        now - consensusRef.current.time < 1200
                      ) {
                        foundCode = qRes.code;
                      } else {
                        consensusRef.current = { code: qRes.code, count: 1, time: now };
                      }
                    }
                  }
                }

                if (foundCode && !cancelled) {
                  emitDetectedCode(foundCode);
                }
              }
            } catch {
              // Ignore single-frame processing errors
            }
          }

          if (!cancelled) {
            loopTimer = setTimeout(scanTick, 180);
          }
        };

        loopTimer = setTimeout(scanTick, 250);
      } catch (err: any) {
        if (!cancelled) {
          setStatus('ERROR');
          const raw = err?.message || String(err || '');
          if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('notallowed')) {
            setErrorMsg(
              'Izin kamera ditolak browser. Izinkan akses kamera di ikon gembok/kamera address bar, atau gunakan Scan dari Foto / Scanner USB.'
            );
          } else {
            setErrorMsg(
              'Kamera tidak dapat diaktifkan. Anda tetap bisa menggunakan tombol Scan dari Foto, alat scanner USB/Bluetooth, atau Input Manual.'
            );
          }
        }
      }
    };

    startCameraAndLoop();

    return () => {
      cancelled = true;
      if (loopTimer) clearTimeout(loopTimer);
      stopStream();
    };
  }, [isActive, selectedCameraId, stopStream, emitDetectedCode]);

  // Fallback: scan barcode from a still photo/image file (great when laptop webcam has no close-up focus)
  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsScanningFile(true);
    setFileFeedback(null);

    try {
      let decoded: string | null = null;

      // 1. Try native BarcodeDetector on ImageBitmap
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
          const bitmap = await createImageBitmap(file);
          const DetectorCtor = (window as any).BarcodeDetector;
          const detector = new DetectorCtor({ formats: NATIVE_FORMATS });
          const results = await detector.detect(bitmap);
          bitmap.close?.();
          if (Array.isArray(results) && results[0]?.rawValue) {
            decoded = String(results[0].rawValue).trim();
          }
        } catch {
          // Continue to next engine
        }
      }

      // 2. Try Quagga2 on uploaded photo (excellent for 1D retail barcodes)
      if (!decoded) {
        const objectUrl = URL.createObjectURL(file);
        try {
          const qRes = await decodeCanvasWithQuagga(objectUrl);
          if (qRes?.code) {
            decoded = qRes.code;
          }
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }

      // 3. Try html5-qrcode scanFile (covers QR + additional formats)
      if (!decoded) {
        const tempId = `hidden-file-scan-${Date.now()}`;
        const tempDiv = document.createElement('div');
        tempDiv.id = tempId;
        tempDiv.style.display = 'none';
        document.body.appendChild(tempDiv);
        try {
          const html5 = new Html5Qrcode(tempId, {
            formatsToSupport: SUPPORTED_HTML5_FORMATS,
            verbose: false,
          });
          decoded = await html5.scanFile(file, false);
          html5.clear();
        } catch {
          // Not decoded
        } finally {
          tempDiv.remove();
        }
      }

      if (decoded) {
        emitDetectedCode(decoded);
        setFileFeedback(null);
      } else {
        setFileFeedback(
          'Barcode tidak terbaca pada foto ini. Pastikan garis barcode terlihat jelas, fokus, dan tidak terpotong.'
        );
      }
    } finally {
      setIsScanningFile(false);
    }
  };

  if (!isActive) return null;

  return (
    <div
      className={`rounded-2xl border overflow-hidden bg-slate-950 ${
        mobileFocused ? 'border-slate-800 shadow-xl' : 'rounded-xl border-slate-200'
      }`}
    >
      {/* Camera Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Camera className="w-4 h-4 text-blue-400 shrink-0" />
          <span>{mobileFocused ? 'Kamera Scan' : 'Pemindai Kamera'}</span>
          {status === 'RUNNING' && videoRes && (
            <span className="text-[11px] font-mono font-normal text-slate-400">· {videoRes}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {cameras.length > 1 && (
            <select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="text-[11px] bg-slate-800 border border-slate-700 text-slate-200 rounded-lg px-2 py-1.5 focus:outline-hidden max-w-[140px] truncate"
              aria-label="Pilih Kamera"
            >
              <option value="">Kamera Utama</option>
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
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <CameraOff className="w-3.5 h-3.5" />
            <span>{mobileFocused ? 'Jeda' : 'Tutup'}</span>
          </button>
        </div>
      </div>

      {/* Live Video Viewport */}
      <div
        className={`relative bg-slate-950 overflow-hidden flex items-center justify-center ${
          mobileFocused ? 'aspect-[4/3]' : 'aspect-video'
        }`}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          style={{
            transform: `${mirrored ? 'scaleX(-1) ' : ''}scale(${zoom})`,
          }}
          className={`w-full h-full object-cover transition-transform duration-200 ${
            status === 'RUNNING' ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Wide 1D Barcode Targeting Overlay */}
        {status === 'RUNNING' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <div className="w-[86%] h-[46%] rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.42)] relative flex items-center justify-center">
              {/* Red horizontal laser alignment guide for 1D barcodes */}
              <div className="w-[92%] h-[2px] bg-rose-500/90 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
              {/* Corner brackets */}
              <span className="absolute -top-0.5 -left-0.5 w-4 h-4 border-t-4 border-l-4 border-blue-400 rounded-tl-md" />
              <span className="absolute -top-0.5 -right-0.5 w-4 h-4 border-t-4 border-r-4 border-blue-400 rounded-tr-md" />
              <span className="absolute -bottom-0.5 -left-0.5 w-4 h-4 border-b-4 border-l-4 border-blue-400 rounded-bl-md" />
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 border-b-4 border-r-4 border-blue-400 rounded-br-md" />
            </div>
          </div>
        )}

        {status === 'STARTING' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-slate-300 gap-2 text-xs">
            <RefreshCw className="w-5 h-5 animate-spin text-blue-400" />
            <span>Mengaktifkan kamera HD...</span>
          </div>
        )}

        {status === 'ERROR' && (
          <div className="p-5 text-center max-w-sm space-y-2.5 z-10">
            <AlertCircle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-xs font-semibold text-white">Kamera Tidak Tersedia</p>
            <p className="text-[11px] text-slate-300 leading-relaxed">{errorMsg}</p>
          </div>
        )}

        {lastFlashCode && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-emerald-600/95 text-white text-xs font-mono font-bold shadow-lg flex items-center gap-1.5 z-10 whitespace-nowrap">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Terbaca: {lastFlashCode}</span>
          </div>
        )}
      </div>

      {/* Camera Helper Toolbar */}
      <div className="px-3.5 py-2.5 bg-slate-900 border-t border-slate-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1 text-slate-300">
            <ZoomIn className="w-3.5 h-3.5 text-slate-400 mr-0.5" />
            {([1, 1.5, 2] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`min-h-[32px] px-2.5 py-1 rounded-md font-mono font-semibold transition-colors cursor-pointer ${
                  zoom === z
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {z}x
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHighContrast((prev) => !prev)}
              className={`min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                highContrast
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
              title="Tingkatkan kontras hitam-putih agar barcode lebih mudah terbaca"
            >
              <Contrast className="w-3 h-3" />
              <span>Kontras</span>
            </button>

            {!mobileFocused && (
              <button
                type="button"
                onClick={() => setMirrored((prev) => !prev)}
                className={`min-h-[32px] inline-flex items-center gap-1 px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  mirrored
                    ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
                title="Balik tampilan preview kamera"
              >
                <FlipHorizontal2 className="w-3 h-3" />
                <span>Mirror</span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleScanImageFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={isScanningFile}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <ImageUp className="w-3 h-3" />
              <span>{isScanningFile ? 'Membaca...' : 'Scan Foto'}</span>
            </button>
          </div>
        </div>

        {!mobileFocused && (
          <p className="text-[11px] text-slate-400 leading-snug">
            Tips kamera laptop: pegang barcode sejajar garis merah pada jarak <strong>15–25 cm</strong> (jangan terlalu dekat agar lensa laptop tidak buram) di tempat terang, atau gunakan tombol <strong>Zoom 1.5x / 2x</strong>.
          </p>
        )}

        {fileFeedback && (
          <p className="text-[11px] text-amber-300 bg-amber-950/60 border border-amber-800/60 rounded-lg px-2.5 py-1.5">
            {fileFeedback}
          </p>
        )}
      </div>
    </div>
  );
};
