import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
} from 'react';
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
  createRemoteScanSession,
  updateRemoteScanSession,
  closeRemoteScanSession,
  subscribeIncomingRemoteScans,
} from '../services/remoteScannerService';
import { getTodayWIB } from '../utils/dateUtils';
import { useAuth } from './AuthContext';
import { useToast } from '../components/NotificationToast';
import { RemoteScannerModal } from '../components/RemoteScannerModal';
import {
  playScanSuccessBeep,
  playScanErrorBeep,
  playCheckoutCompleteChime,
} from '../utils/scannerAudio';

export interface CartItem {
  productId: string;
  productName: string;
  barcode?: string;
  qty: number;
  inputMethod: 'SCAN' | 'MANUAL';
  lastUpdatedAt: number;
}

export interface ScanFeedback {
  type: 'success' | 'error' | 'info';
  title: string;
  detail: string;
  timestamp: number;
}

export const OUT_MODES: Array<{ id: BarcodeScanMode; label: string; shortLabel: string }> = [
  { id: 'KELUAR_PENJUALAN', label: 'Penjualan Kasir / Lainnya', shortLabel: 'Penjualan Kasir' },
  { id: 'KELUAR_SHOPEE', label: 'Penjualan Shopee', shortLabel: 'Shopee' },
  { id: 'KELUAR_TIKTOK', label: 'Penjualan TikTok', shortLabel: 'TikTok' },
  { id: 'KELUAR_NON_PENJUALAN', label: 'Non-Penjualan (Sample/Internal)', shortLabel: 'Non-Penjualan' },
];

export const IN_MODES: Array<{ id: BarcodeScanMode; label: string; shortLabel: string }> = [
  { id: 'MASUK', label: 'Stok Masuk (Pembelian / Restock)', shortLabel: 'Stok Masuk' },
  { id: 'RETUR', label: 'Retur Penjualan (Barang Kembali)', shortLabel: 'Retur Masuk' },
];

interface ScannerSessionContextValue {
  // Direction & Mode
  direction: 'OUT' | 'IN';
  scanMode: BarcodeScanMode;
  setScanMode: React.Dispatch<React.SetStateAction<BarcodeScanMode>>;
  handleSelectDirection: (nextDir: 'OUT' | 'IN') => void;
  autoProcessMode: boolean;
  setAutoProcessMode: React.Dispatch<React.SetStateAction<boolean>>;
  soundEnabled: boolean;
  setSoundEnabled: React.Dispatch<React.SetStateAction<boolean>>;

  // Cart & Checkout
  cart: CartItem[];
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  highlightedProductId: string | null;
  txDate: string;
  setTxDate: React.Dispatch<React.SetStateAction<string>>;
  referenceNo: string;
  setReferenceNo: React.Dispatch<React.SetStateAction<string>>;
  notes: string;
  setNotes: React.Dispatch<React.SetStateAction<string>>;
  isSubmitting: boolean;
  feedback: ScanFeedback | null;
  setFeedback: React.Dispatch<React.SetStateAction<ScanFeedback | null>>;
  cartValidation: {
    totalItems: number;
    totalUnits: number;
    insufficientIds: Set<string>;
    hasError: boolean;
  };
  handleUpdateCartQty: (productId: string, nextQty: number) => void;
  handleRemoveCartItem: (productId: string) => void;
  handleCommitCart: () => Promise<void>;

  // Scanning & Binding
  addProductToSession: (product: Product, qtyToAdd?: number, method?: 'SCAN' | 'MANUAL') => void;
  handleProcessScannedCode: (rawCode: string, fromRemote?: boolean) => void;
  unknownBarcode: string | null;
  setUnknownBarcode: React.Dispatch<React.SetStateAction<string | null>>;
  bindTargetProductId: string;
  setBindTargetProductId: React.Dispatch<React.SetStateAction<string>>;
  bindSearch: string;
  setBindSearch: React.Dispatch<React.SetStateAction<string>>;
  isBindingBarcode: boolean;
  handleBindUnknownBarcode: () => Promise<void>;

  // Remote Wireless Phone Scanner Session
  remoteSession: RemoteScanSession | null;
  isCreatingRemoteSession: boolean;
  showRemoteQrModal: boolean;
  setShowRemoteQrModal: React.Dispatch<React.SetStateAction<boolean>>;
  phoneConnected: boolean;
  connectedDeviceLabel: string;
  remoteScanCount: number;
  handleStartOrShowRemoteScanner: () => Promise<void>;
  handleDisconnectRemoteScanner: () => Promise<void>;
}

const ScannerSessionContext = createContext<ScannerSessionContextValue | null>(null);

interface ScannerSessionProviderProps {
  products: Product[];
  currentTab: string;
  onRefreshData: () => Promise<void>;
  children: React.ReactNode;
}

export const ScannerSessionProvider: React.FC<ScannerSessionProviderProps> = ({
  products,
  currentTab,
  onRefreshData,
  children,
}) => {
  const { user, openLoginModal } = useAuth();
  const { showToast } = useToast();

  // Transaction direction & exact status mode
  const [direction, setDirection] = useState<'OUT' | 'IN'>('OUT');
  const [scanMode, setScanMode] = useState<BarcodeScanMode>('KELUAR_PENJUALAN');
  const [autoProcessMode, setAutoProcessMode] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Remote Wireless Phone Scanner Pairing State
  const [remoteSession, setRemoteSession] = useState<RemoteScanSession | null>(null);
  const [isCreatingRemoteSession, setIsCreatingRemoteSession] = useState<boolean>(false);
  const [showRemoteQrModal, setShowRemoteQrModal] = useState<boolean>(false);
  const [phoneConnected, setPhoneConnected] = useState<boolean>(false);
  const [connectedDeviceLabel, setConnectedDeviceLabel] = useState<string>('');
  const [remoteScanCount, setRemoteScanCount] = useState<number>(0);

  // Cart & transaction metadata
  const [cart, setCart] = useState<CartItem[]>([]);
  const [highlightedProductId, setHighlightedProductId] = useState<string | null>(null);
  const [txDate, setTxDate] = useState<string>(getTodayWIB());
  const [referenceNo, setReferenceNo] = useState<string>(() => generateId('POS-OUT'));
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);

  // Unrecognized barcode bind state
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [bindTargetProductId, setBindTargetProductId] = useState<string>('');
  const [bindSearch, setBindSearch] = useState<string>('');
  const [isBindingBarcode, setIsBindingBarcode] = useState<boolean>(false);

  const autoProcessingLockRef = useRef<boolean>(false);
  const currentTabRef = useRef<string>(currentTab);
  const prevUserUidRef = useRef<string | null>(user?.uid || null);
  const remoteSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    currentTabRef.current = currentTab;
  }, [currentTab]);

  useEffect(() => {
    remoteSessionIdRef.current = remoteSession?.id || null;
  }, [remoteSession?.id]);

  // Close remote session cleanly only if user explicitly logs out
  useEffect(() => {
    const nextUid = user?.uid || null;
    if (prevUserUidRef.current && !nextUid && remoteSessionIdRef.current) {
      const id = remoteSessionIdRef.current;
      setRemoteSession(null);
      setPhoneConnected(false);
      setConnectedDeviceLabel('');
      setRemoteScanCount(0);
      setShowRemoteQrModal(false);
      closeRemoteScanSession(id);
    }
    prevUserUidRef.current = nextUid;
  }, [user?.uid]);

  // Lookup maps
  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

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

  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  const handleSelectDirection = useCallback((nextDir: 'OUT' | 'IN') => {
    setDirection(nextDir);
    if (nextDir === 'OUT') {
      setScanMode('KELUAR_PENJUALAN');
      setReferenceNo(generateId('POS-OUT'));
    } else {
      setScanMode('MASUK');
      setReferenceNo(generateId('SCAN-IN'));
    }
  }, []);

  const cartValidation = useMemo(() => {
    let totalUnits = 0;
    const insufficientIds = new Set<string>();

    for (const item of cart) {
      totalUnits += item.qty;
      const prod = productById.get(item.productId);
      if (direction === 'OUT' && prod && item.qty > prod.currentStock) {
        insufficientIds.add(item.productId);
      }
    }

    return {
      totalItems: cart.length,
      totalUnits,
      insufficientIds,
      hasError: insufficientIds.size > 0,
    };
  }, [cart, direction, productById]);

  const triggerHighlight = useCallback((productId: string) => {
    setHighlightedProductId(productId);
    setTimeout(() => {
      setHighlightedProductId((prev) => (prev === productId ? null : prev));
    }, 850);
  }, []);

  const processInstantSingleItem = useCallback(
    async (product: Product, qty: number, method: 'SCAN' | 'MANUAL', fromRemote: boolean = false) => {
      if (!user) {
        if (soundEnabled) playScanErrorBeep();
        showToast(
          'warning',
          'Login Diperlukan',
          'Silakan login akun Google terlebih dahulu agar perubahan stok tersimpan.'
        );
        openLoginModal();
        return;
      }

      if (direction === 'OUT' && product.currentStock < qty) {
        if (soundEnabled) playScanErrorBeep();
        const title = `Stok "${product.name}" Tidak Cukup`;
        const detail = `Stok tersisa ${product.currentStock} unit, tidak dapat memotong ${qty} unit.`;
        setFeedback({ type: 'error', title, detail, timestamp: Date.now() });
        if (fromRemote || currentTabRef.current !== 'scan-barcode') {
          showToast('error', title, detail);
        }
        return;
      }

      if (autoProcessingLockRef.current) return;
      autoProcessingLockRef.current = true;
      setIsSubmitting(true);

      try {
        await recordBarcodeScanTransaction({
          mode: scanMode,
          date: txDate,
          referenceNo,
          notes,
          items: [{ productId: product.id, qty, inputMethod: method }],
          userEmail: user.email || 'Kasir Gudang',
        });

        const newStock =
          direction === 'IN' ? product.currentStock + qty : product.currentStock - qty;

        if (soundEnabled) playScanSuccessBeep();
        const title = `${direction === 'IN' ? 'Stok Bertambah' : 'Stok Terpotong'}: ${product.name}`;
        const detail = `${direction === 'IN' ? '+' : '-'}${qty} unit · Sisa stok: ${newStock.toLocaleString()} unit`;
        setFeedback({ type: 'success', title, detail, timestamp: Date.now() });

        if (fromRemote && currentTabRef.current !== 'scan-barcode') {
          showToast('success', `Scan HP · ${title}`, detail);
        }

        await onRefreshData();
      } catch (err: any) {
        if (soundEnabled) playScanErrorBeep();
        const detail = err?.message || 'Terjadi kesalahan saat menyimpan transaksi.';
        setFeedback({
          type: 'error',
          title: 'Gagal Memproses Otomatis',
          detail,
          timestamp: Date.now(),
        });
        if (fromRemote || currentTabRef.current !== 'scan-barcode') {
          showToast('error', 'Gagal Memproses Scan HP', detail);
        }
      } finally {
        autoProcessingLockRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      user,
      soundEnabled,
      showToast,
      openLoginModal,
      direction,
      scanMode,
      txDate,
      referenceNo,
      notes,
      onRefreshData,
    ]
  );

  const addProductToSession = useCallback(
    (
      product: Product,
      qtyToAdd: number = 1,
      method: 'SCAN' | 'MANUAL' = 'SCAN',
      fromRemote: boolean = false
    ) => {
      const cleanQty = Math.max(1, Math.round(qtyToAdd));
      setUnknownBarcode(null);

      if (autoProcessMode) {
        processInstantSingleItem(product, cleanQty, method, fromRemote);
        return;
      }

      const existingItem = cart.find((c) => c.productId === product.id);
      const projectedQty = (existingItem?.qty || 0) + cleanQty;

      if (direction === 'OUT' && projectedQty > product.currentStock) {
        if (soundEnabled) playScanErrorBeep();
        const title = `Stok "${product.name}" Tidak Mencukupi`;
        const detail = `Tersedia di gudang: ${product.currentStock} unit (di keranjang sudah ${
          existingItem?.qty || 0
        } unit).`;
        setFeedback({ type: 'error', title, detail, timestamp: Date.now() });
        if (fromRemote && currentTabRef.current !== 'scan-barcode') {
          showToast('error', title, detail);
        }
        return;
      }

      setCart((prev) => {
        const idx = prev.findIndex((item) => item.productId === product.id);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = {
            ...updated[idx],
            qty: updated[idx].qty + cleanQty,
            lastUpdatedAt: Date.now(),
          };
          return updated;
        }
        return [
          {
            productId: product.id,
            productName: product.name,
            barcode: product.barcode,
            qty: cleanQty,
            inputMethod: method,
            lastUpdatedAt: Date.now(),
          },
          ...prev,
        ];
      });

      if (soundEnabled) playScanSuccessBeep();
      triggerHighlight(product.id);
      const detail = `${method === 'SCAN' ? 'Scan berhasil' : 'Ditambahkan manual'} (+${cleanQty}) · Total di keranjang: ${projectedQty} unit`;
      setFeedback({
        type: 'success',
        title: product.name,
        detail,
        timestamp: Date.now(),
      });

      if (fromRemote && currentTabRef.current !== 'scan-barcode') {
        showToast('success', `Scan HP Masuk Keranjang: ${product.name}`, detail);
      }
    },
    [
      autoProcessMode,
      processInstantSingleItem,
      cart,
      direction,
      soundEnabled,
      triggerHighlight,
      showToast,
    ]
  );

  const handleProcessScannedCode = useCallback(
    (rawCode: string, fromRemote: boolean = false) => {
      const clean = normalizeBarcode(rawCode);
      if (!clean) return;

      const upper = clean.toUpperCase();
      let matched = productByBarcode.get(upper);

      if (!matched) {
        const lower = rawCode.trim().toLowerCase();
        matched = activeProducts.find((p) => p.name.toLowerCase() === lower);
      }

      if (!matched) {
        if (soundEnabled) playScanErrorBeep();
        setUnknownBarcode(clean);
        setBindTargetProductId('');
        setBindSearch('');
        const title = `Barcode "${clean}" Tidak Dikenali`;
        const detail =
          'Hubungkan kode ini ke barang yang sudah ada di menu Scan Barcode, atau pilih barang lewat Input Manual.';
        setFeedback({ type: 'error', title, detail, timestamp: Date.now() });
        if (fromRemote && currentTabRef.current !== 'scan-barcode') {
          showToast('error', title, 'Buka menu Scan Barcode untuk menghubungkan kode ini ke produk.');
        }
        return;
      }

      if (!matched.isActive) {
        if (soundEnabled) playScanErrorBeep();
        const title = `"${matched.name}" Berstatus Nonaktif`;
        const detail = 'Aktifkan kembali barang ini di Master Barang sebelum memproses transaksi.';
        setFeedback({ type: 'error', title, detail, timestamp: Date.now() });
        if (fromRemote && currentTabRef.current !== 'scan-barcode') {
          showToast('error', title, detail);
        }
        return;
      }

      addProductToSession(matched, 1, 'SCAN', fromRemote);
    },
    [productByBarcode, activeProducts, soundEnabled, addProductToSession, showToast]
  );

  const handleBindUnknownBarcode = useCallback(async () => {
    if (!unknownBarcode || !bindTargetProductId) return;
    if (!user) {
      showToast(
        'warning',
        'Login Diperlukan',
        'Silakan login dengan akun Google untuk menghubungkan barcode.'
      );
      openLoginModal();
      return;
    }

    const targetProduct = productById.get(bindTargetProductId);
    if (!targetProduct) return;

    try {
      setIsBindingBarcode(true);
      const savedCode = await assignProductBarcode(targetProduct.id, unknownBarcode);
      showToast(
        'success',
        'Barcode Terhubung',
        `Kode "${savedCode}" kini terdaftar pada "${targetProduct.name}".`
      );
      await onRefreshData();
      setUnknownBarcode(null);
      addProductToSession({ ...targetProduct, barcode: savedCode }, 1, 'SCAN');
    } catch (err: any) {
      if (soundEnabled) playScanErrorBeep();
      showToast('error', 'Gagal Menghubungkan Barcode', err?.message || 'Terjadi kesalahan.');
    } finally {
      setIsBindingBarcode(false);
    }
  }, [
    unknownBarcode,
    bindTargetProductId,
    user,
    showToast,
    openLoginModal,
    productById,
    onRefreshData,
    addProductToSession,
    soundEnabled,
  ]);

  const handleUpdateCartQty = useCallback((productId: string, nextQty: number) => {
    if (!Number.isFinite(nextQty)) return;
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId ? { ...item, qty: Math.round(nextQty) } : item
      )
    );
  }, []);

  const handleRemoveCartItem = useCallback((productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  }, []);

  const handleCommitCart = useCallback(async () => {
    if (cart.length === 0) return;

    if (!user) {
      showToast(
        'warning',
        'Login Diperlukan',
        'Silakan login akun Google untuk menyimpan transaksi stok.'
      );
      openLoginModal();
      return;
    }

    if (cartValidation.hasError) {
      if (soundEnabled) playScanErrorBeep();
      showToast(
        'error',
        'Stok Tidak Mencukupi',
        'Periksa barang yang ditandai merah di keranjang sebelum memproses.'
      );
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await recordBarcodeScanTransaction({
        mode: scanMode,
        date: txDate,
        referenceNo,
        notes,
        items: cart.map((c) => ({
          productId: c.productId,
          qty: c.qty,
          inputMethod: c.inputMethod,
        })),
        userEmail: user.email || 'Kasir Gudang',
      });

      if (soundEnabled) playCheckoutCompleteChime();

      const actionWord = direction === 'IN' ? 'ditambahkan' : 'dipotong';
      showToast(
        'success',
        'Transaksi Barcode Berhasil',
        `${res.transactions.length} jenis barang (${res.totalQty.toLocaleString()} unit) otomatis ${actionWord} dari stok gudang.`
      );

      setFeedback({
        type: 'success',
        title: `Transaksi ${referenceNo} Selesai`,
        detail: `${res.transactions.length} barang · Total ${res.totalQty.toLocaleString()} unit telah ${actionWord}.`,
        timestamp: Date.now(),
      });

      setCart([]);
      setNotes('');
      setReferenceNo(generateId(direction === 'IN' ? 'SCAN-IN' : 'POS-OUT'));
      await onRefreshData();
    } catch (err: any) {
      if (soundEnabled) playScanErrorBeep();
      showToast('error', 'Gagal Memproses Transaksi', err?.message || 'Terjadi kesalahan sistem.');
    } finally {
      setIsSubmitting(false);
    }
  }, [
    cart,
    user,
    cartValidation.hasError,
    soundEnabled,
    showToast,
    openLoginModal,
    scanMode,
    txDate,
    referenceNo,
    notes,
    direction,
    onRefreshData,
  ]);

  const activeSubModes = direction === 'OUT' ? OUT_MODES : IN_MODES;
  const activeModeLabel =
    activeSubModes.find((m) => m.id === scanMode)?.label || scanMode;
  const remoteModeDisplay = `${direction === 'IN' ? 'Barang Masuk' : 'Barang Keluar'} · ${activeModeLabel}`;

  // Keep latest scan handler in ref so app-level Firestore listener never stale-closes
  const processScannedCodeRef = useRef(handleProcessScannedCode);
  useEffect(() => {
    processScannedCodeRef.current = handleProcessScannedCode;
  }, [handleProcessScannedCode]);

  // Sync laptop active mode label to paired mobile phone
  useEffect(() => {
    if (!remoteSession?.id) return;
    updateRemoteScanSession(remoteSession.id, { modeLabel: remoteModeDisplay });
  }, [remoteSession?.id, remoteModeDisplay]);

  // Push latest scan outcome back to paired mobile phone
  useEffect(() => {
    if (!remoteSession?.id || !feedback) return;
    updateRemoteScanSession(remoteSession.id, {
      lastScanFeedback: `${feedback.title} — ${feedback.detail}`,
      lastScanStatus: feedback.type === 'error' ? 'ERROR' : 'SUCCESS',
      lastScanAt: new Date(feedback.timestamp).toISOString(),
    });
  }, [remoteSession?.id, feedback]);

  // Persistent app-level listener for incoming remote scans across ALL menus
  useEffect(() => {
    if (!remoteSession?.id || !user?.uid) return;

    const unsub = subscribeIncomingRemoteScans(
      remoteSession.id,
      user.uid,
      (event) => {
        setPhoneConnected(true);
        if (event.deviceLabel) setConnectedDeviceLabel(event.deviceLabel);

        if (event.barcode === PHONE_CONNECTED_SIGNAL) {
          showToast(
            'success',
            'Kamera HP Terhubung',
            `${event.deviceLabel || 'HP'} tersambung ke sesi ${remoteSession.id}. Tetap aktif meski Anda membuka menu lain.`
          );
          updateRemoteScanSession(remoteSession.id, {
            lastScanFeedback: 'Terhubung ke laptop — silakan scan barcode barang',
            lastScanStatus: 'SUCCESS',
            lastScanAt: new Date().toISOString(),
          });
          return;
        }

        setRemoteScanCount((prev) => prev + 1);
        processScannedCodeRef.current(event.barcode, true);
      },
      (err) => {
        console.error('Remote scan listener error:', err);
      }
    );

    return () => unsub();
  }, [remoteSession?.id, user?.uid, showToast]);

  const handleStartOrShowRemoteScanner = useCallback(async () => {
    if (remoteSession) {
      setShowRemoteQrModal(true);
      return;
    }

    if (!user) {
      showToast(
        'warning',
        'Login Diperlukan',
        'Silakan login akun Google di laptop terlebih dahulu untuk menghubungkan kamera HP.'
      );
      openLoginModal();
      return;
    }

    try {
      setIsCreatingRemoteSession(true);
      const created = await createRemoteScanSession(user.uid, remoteModeDisplay);
      setRemoteSession(created);
      setPhoneConnected(false);
      setConnectedDeviceLabel('');
      setRemoteScanCount(0);
      setShowRemoteQrModal(true);
    } catch (err: any) {
      showToast(
        'error',
        'Gagal Membuat Sesi Scanner HP',
        err?.message || 'Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      setIsCreatingRemoteSession(false);
    }
  }, [remoteSession, user, showToast, openLoginModal, remoteModeDisplay]);

  const handleDisconnectRemoteScanner = useCallback(async () => {
    const id = remoteSession?.id;
    setShowRemoteQrModal(false);
    setRemoteSession(null);
    setPhoneConnected(false);
    setConnectedDeviceLabel('');
    setRemoteScanCount(0);
    if (id) {
      await closeRemoteScanSession(id);
      showToast('info', 'Scanner HP Diputuskan', `Sesi ${id} telah ditutup.`);
    }
  }, [remoteSession?.id, showToast]);

  return (
    <ScannerSessionContext.Provider
      value={{
        direction,
        scanMode,
        setScanMode,
        handleSelectDirection,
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
        showRemoteQrModal,
        setShowRemoteQrModal,
        phoneConnected,
        connectedDeviceLabel,
        remoteScanCount,
        handleStartOrShowRemoteScanner,
        handleDisconnectRemoteScanner,
      }}
    >
      {children}

      {/* Global QR Pairing Modal — accessible from Scan Barcode or any menu header */}
      <RemoteScannerModal
        isOpen={showRemoteQrModal}
        session={remoteSession}
        phoneConnected={phoneConnected}
        connectedDeviceLabel={connectedDeviceLabel}
        remoteScanCount={remoteScanCount}
        onCloseModal={() => setShowRemoteQrModal(false)}
        onDisconnectSession={handleDisconnectRemoteScanner}
      />
    </ScannerSessionContext.Provider>
  );
};

export function useScannerSession(): ScannerSessionContextValue {
  const ctx = useContext(ScannerSessionContext);
  if (!ctx) {
    throw new Error('useScannerSession must be used inside ScannerSessionProvider');
  }
  return ctx;
}
