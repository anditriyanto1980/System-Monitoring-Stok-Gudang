import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Product } from '../types/inventory';
import { X, Download, Copy, Check, Barcode } from 'lucide-react';
import { useToast } from './NotificationToast';

interface BarcodeLabelModalProps {
  product: Product | null;
  onClose: () => void;
}

export const BarcodeLabelModal: React.FC<BarcodeLabelModalProps> = ({
  product,
  onClose,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const code = product?.barcode?.trim() || product?.id || '';

  useEffect(() => {
    if (!product || !svgRef.current || !code) return;
    setRenderError(null);

    const isEan13 = /^\d{13}$/.test(code);
    try {
      JsBarcode(svgRef.current, code, {
        format: isEan13 ? 'EAN13' : 'CODE128',
        lineColor: '#0f172a',
        background: '#ffffff',
        width: 2.2,
        height: 76,
        displayValue: true,
        font: 'monospace',
        fontSize: 15,
        fontOptions: 'bold',
        margin: 12,
      });
    } catch {
      // Fallback to CODE128 if EAN13 checksum is non-standard
      try {
        JsBarcode(svgRef.current, code, {
          format: 'CODE128',
          lineColor: '#0f172a',
          background: '#ffffff',
          width: 2.2,
          height: 76,
          displayValue: true,
          font: 'monospace',
          fontSize: 15,
          fontOptions: 'bold',
          margin: 12,
        });
      } catch (err: any) {
        setRenderError(err?.message || 'Format barcode tidak dapat dirender.');
      }
    }
  }, [product, code]);

  if (!product) return null;

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      showToast('success', 'Kode Disalin', `Barcode "${code}" disalin ke clipboard.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('error', 'Gagal Menyalin', 'Browser tidak mengizinkan akses clipboard.');
    }
  };

  const handleDownloadPng = () => {
    if (!svgRef.current) return;
    const svgXml = new XMLSerializer().serializeToString(svgRef.current);
    const svgBlob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const padX = 32;
      const headerHeight = 56;
      const footerHeight = 24;
      canvas.width = Math.max(480, img.width + padX * 2);
      canvas.height = img.height + headerHeight + footerHeight;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        return;
      }

      // Crisp white sticker background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Subtle border
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

      // Product Name
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      const title =
        product.name.length > 42 ? `${product.name.slice(0, 40)}...` : product.name;
      ctx.fillText(title, canvas.width / 2, 34);

      // Draw barcode centered
      const drawX = (canvas.width - img.width) / 2;
      ctx.drawImage(img, drawX, headerHeight);

      URL.revokeObjectURL(url);

      const pngUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      const safeName = product.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
      link.download = `Barcode_${safeName}_${code}.png`;
      link.href = pngUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('success', 'Label Diunduh', 'Gambar label barcode PNG siap dicetak.');
    };
    img.src = url;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Barcode className="w-5 h-5 text-blue-600" />
            <h3 className="text-base font-bold text-slate-900">Label Barcode Barang</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Tutup modal barcode"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="text-center">
            <p className="text-sm font-bold text-slate-900">{product.name}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              ID: <span className="font-mono">{product.id}</span> · Stok saat ini:{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-700">
                {product.currentStock.toLocaleString()}
              </span>
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col items-center justify-center min-h-[136px]">
            {renderError ? (
              <p className="text-xs text-rose-600">{renderError}</p>
            ) : (
              <svg ref={svgRef} className="max-w-full h-auto" />
            )}
          </div>

          <p className="text-[11px] text-slate-500 text-center">
            Label ini dapat langsung dipindai menggunakan alat scanner USB/Bluetooth maupun kamera HP pada menu <strong>Scan Barcode</strong>.
          </p>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleCopyCode}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Tersalin' : 'Salin Kode'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={!!renderError}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Label PNG</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
