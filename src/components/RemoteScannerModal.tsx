import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { RemoteScanSession, buildRemoteScannerUrl } from '../services/remoteScannerService';
import {
  X,
  Smartphone,
  Copy,
  Check,
  Wifi,
  Power,
  QrCode,
  CheckCircle2,
} from 'lucide-react';
import { useToast } from './NotificationToast';

interface RemoteScannerModalProps {
  isOpen: boolean;
  session: RemoteScanSession | null;
  phoneConnected: boolean;
  connectedDeviceLabel: string;
  remoteScanCount: number;
  onCloseModal: () => void;
  onDisconnectSession: () => void;
}

export const RemoteScannerModal: React.FC<RemoteScannerModalProps> = ({
  isOpen,
  session,
  phoneConnected,
  connectedDeviceLabel,
  remoteScanCount,
  onCloseModal,
  onDisconnectSession,
}) => {
  const { showToast } = useToast();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const pairingUrl = session ? buildRemoteScannerUrl(session.id, session.pairingToken) : '';

  useEffect(() => {
    if (!isOpen || !pairingUrl) {
      setQrDataUrl('');
      return;
    }

    let cancelled = false;
    QRCode.toDataURL(pairingUrl, {
      width: 260,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, pairingUrl]);

  if (!isOpen || !session) return null;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(pairingUrl);
      setCopiedLink(true);
      showToast(
        'success',
        'Link Scanner Disalin',
        'Anda bisa menempel link ini ke WhatsApp/browser HP untuk langsung menyambungkan kamera HP.'
      );
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      showToast('error', 'Gagal Menyalin', 'Browser tidak mengizinkan akses clipboard.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Hubungkan Kamera HP (Wireless)
              </h3>
              <p className="text-[11px] text-slate-500">
                Scan QR di bawah pakai HP — hasil scan otomatis masuk ke laptop ini
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseModal}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Tutup jendela QR"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Connection Status Banner */}
        <div
          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            phoneConnected
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-blue-50/70 border-blue-200 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {phoneConnected ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Wifi className="w-4 h-4 text-blue-600 shrink-0" />
            )}
            <span className="font-semibold truncate">
              {phoneConnected
                ? `${connectedDeviceLabel || 'Kamera HP'} Terhubung`
                : 'Menunggu HP memindai QR Code...'}
            </span>
          </div>
          {phoneConnected && (
            <span className="font-mono tabular-nums text-[11px] font-bold text-emerald-700 shrink-0">
              {remoteScanCount} scan
            </span>
          )}
        </div>

        {/* QR Code Box */}
        <div className="flex flex-col items-center gap-3">
          <div className="p-3 bg-white border-2 border-slate-200 rounded-2xl flex items-center justify-center min-h-[224px] min-w-[224px]">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="QR Code Pairing Scanner HP"
                className="w-52 h-52 object-contain"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-slate-400 text-xs">
                <QrCode className="w-8 h-8" />
                <span>Membuat QR Code...</span>
              </div>
            )}
          </div>

          {/* Readable Session Code & PIN for manual phone entry */}
          <div className="w-full grid grid-cols-2 gap-2.5 text-center">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">Kode Sesi</p>
              <p className="text-base font-mono font-bold text-slate-900 tracking-wide mt-0.5">
                {session.id}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] text-slate-500">PIN Pairing</p>
              <p className="text-base font-mono font-bold text-blue-700 tracking-widest mt-0.5">
                {session.pairingToken}
              </p>
            </div>
          </div>
        </div>

        {/* Step-by-step quick instructions */}
        <ol className="text-[11px] text-slate-600 space-y-1 list-decimal pl-4 leading-relaxed">
          <li>Arahkan <strong>kamera bawaan HP</strong> ke QR Code di atas lalu buka link yang muncul (atau klik <strong>Salin Link</strong> dan kirim ke HP Anda).</li>
          <li>Izinkan akses kamera di browser HP. Tidak perlu login ulang di HP.</li>
          <li>Setelah tersambung, Anda bisa menutup jendela ini — setiap barang yang di-scan di HP langsung masuk ke keranjang kasir laptop.</li>
        </ol>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onDisconnectSession}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Power className="w-3.5 h-3.5" />
            <span>Putuskan Sesi</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedLink ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedLink ? 'Tersalin' : 'Salin Link'}</span>
            </button>
            <button
              type="button"
              onClick={onCloseModal}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              Selesai (Tetap Aktif)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
