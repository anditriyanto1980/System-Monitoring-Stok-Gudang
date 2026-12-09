import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ScannerSessionProvider } from './context/ScannerSessionContext';
import { ToastProvider, useToast } from './components/NotificationToast';
import { Header } from './components/Header';
import { Sidebar, NavTab } from './components/Sidebar';
import { LoginModal } from './components/LoginModal';
import {
  Product,
  StockTransaction,
  ProductMapping,
  ImportBatch,
  StockOpnameSession,
} from './types/inventory';
import {
  getAllProducts,
  getAllTransactions,
  getAllProductMappings,
  getAllImportBatches,
  getAllStockOpnames,
  createProductManual,
} from './services/inventoryService';

import { DashboardView } from './views/DashboardView';
import { ScanBarcodeView } from './views/ScanBarcodeView';
import { MobileRemoteScannerView } from './views/MobileRemoteScannerView';
import { MasterBarangView } from './views/MasterBarangView';
import { StokMasukView } from './views/StokMasukView';
import { StokKeluarNonPenjualanView } from './views/StokKeluarNonPenjualanView';
import { StokKeluarPenjualanView } from './views/StokKeluarPenjualanView';
import { StokKeluarMarketplaceView } from './views/StokKeluarMarketplaceView';
import { StokTerkiniView, StockStatusFilter } from './views/StokTerkiniView';
import { StokOpnameView } from './views/StokOpnameView';
import { LaporanStokView } from './views/LaporanStokView';
import { PengaturanView } from './views/PengaturanView';
import { Loader2, RefreshCw } from 'lucide-react';

function getInitialRemoteScanParams(): { active: boolean; sessionId: string; pin: string } {
  if (typeof window === 'undefined') return { active: false, sessionId: '', pin: '' };
  const params = new URLSearchParams(window.location.search);
  const sessionId = (params.get('scanSession') || '').trim();
  const pin = (params.get('pin') || '').trim();
  if (sessionId) {
    return { active: true, sessionId, pin };
  }
  return { active: false, sessionId: '', pin: '' };
}

function WarehouseApp() {
  const { user, loading: authLoading, isMobileDevice } = useAuth();
  const { showToast } = useToast();

  const [remotePhoneMode, setRemotePhoneMode] = useState<{
    active: boolean;
    sessionId: string;
    pin: string;
  }>(() => getInitialRemoteScanParams());
  const [forceFullWebOnMobile, setForceFullWebOnMobile] = useState<boolean>(false);

  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [isOpenMobile, setIsOpenMobile] = useState<boolean>(false);
  const [restockProductId, setRestockProductId] = useState<string | null>(null);
  const [stokTerkiniInitialFilter, setStokTerkiniInitialFilter] = useState<StockStatusFilter>('IN_STOCK');

  // Core Data
  const [products, setProducts] = useState<Product[]>([]);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [mappings, setMappings] = useState<ProductMapping[]>([]);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [opnames, setOpnames] = useState<StockOpnameSession[]>([]);

  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);

  // Fetch all database records
  const loadData = useCallback(async () => {
    try {
      setIsLoadingData(true);
      const [pList, txList, mapList, batchList, opList] = await Promise.all([
        getAllProducts(),
        getAllTransactions(),
        getAllProductMappings(),
        getAllImportBatches(),
        getAllStockOpnames(),
      ]);

      setProducts(pList || []);
      setTransactions(txList || []);
      setMappings(mapList || []);
      setBatches(batchList || []);
      setOpnames(opList || []);
    } catch (err: any) {
      console.error('Error loading inventory data:', err);
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    loadData();
  }, [loadData]);

  // Low stock & out-of-stock counters for sidebar reminder badge
  const lowStockCount = useMemo(() => {
    return products.filter(
      (p) => p.currentStock > 0 && p.minStock && p.currentStock <= p.minStock
    ).length;
  }, [products]);

  const outOfStockCount = useMemo(() => {
    return products.filter((p) => p.isActive && p.currentStock <= 0).length;
  }, [products]);

  const handleSelectTab = (tab: NavTab) => {
    if (tab === 'stok-terkini') {
      setStokTerkiniInitialFilter('IN_STOCK');
    }
    setCurrentTab(tab);
  };

  // Page titles
  const tabTitles: Record<NavTab, string> = {
    dashboard: 'Dashboard Utama',
    'scan-barcode': 'Scan Barcode Kasir & Gudang',
    master: 'Master Data Barang',
    'stok-masuk': 'Stok Masuk & Retur',
    'keluar-non-penjualan': 'Stok Keluar Non-Penjualan',
    'keluar-penjualan': 'Stok Keluar Penjualan (Upload File)',
    'keluar-marketplace': 'Stok Keluar Marketplace (Shopee & TikTok)',
    'stok-terkini': 'Data Stok Terkini & Kartu Stok',
    'stok-opname': 'Stok Opname Gudang',
    laporan: 'Laporan Stok & Audit',
    pengaturan: 'Pengaturan & Pemetaan Alias',
  };

  // Dedicated Mobile-Only Focused Handheld Scanner (or explicit QR Remote Pairing Mode)
  if (remotePhoneMode.active || (isMobileDevice && !forceFullWebOnMobile)) {
    return (
      <MobileRemoteScannerView
        initialSessionId={remotePhoneMode.sessionId}
        initialPin={remotePhoneMode.pin}
        initialSubMode={remotePhoneMode.active ? 'REMOTE' : 'STANDALONE'}
        products={products}
        isLoadingProducts={isLoadingData}
        onRefreshData={loadData}
        onExitToMainApp={() => {
          if (typeof window !== 'undefined' && window.location.search) {
            window.history.replaceState({}, '', window.location.pathname);
          }
          setRemotePhoneMode({ active: false, sessionId: '', pin: '' });
          setForceFullWebOnMobile(true);
        }}
      />
    );
  }

  return (
    <ScannerSessionProvider
      products={products}
      currentTab={currentTab}
      onRefreshData={loadData}
    >
      <div className="min-h-screen bg-slate-100/70 text-slate-800 flex flex-col font-sans">
        <div className="flex flex-1">
          {/* Sidebar */}
        <Sidebar
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          isOpenMobile={isOpenMobile}
          onCloseMobile={() => setIsOpenMobile(false)}
          lowStockCount={lowStockCount}
          outOfStockCount={outOfStockCount}
        />

        {/* Content Wrapper */}
        <div className="flex-1 flex flex-col min-w-0">
          <Header
            onToggleSidebar={() => setIsOpenMobile((prev) => !prev)}
            activeTabTitle={tabTitles[currentTab]}
            products={products}
            onNavigateToRestock={(pId) => {
              setRestockProductId(pId);
              setCurrentTab('stok-masuk');
            }}
            onOpenMobileScanner={() => setForceFullWebOnMobile(false)}
          />

          <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto">
            {isLoadingData && products.length === 0 ? (
              <div className="flex flex-col items-center justify-center min-h-[50vh] text-slate-500 gap-3">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                <p className="text-sm font-medium">Memuat data persediaan gudang...</p>
              </div>
            ) : (
              <>
                {currentTab === 'dashboard' && (
                  <DashboardView
                    products={products}
                    transactions={transactions}
                    onNavigateTab={handleSelectTab}
                    onNavigateToRestock={(pId) => {
                      setRestockProductId(pId);
                      setCurrentTab('stok-masuk');
                    }}
                    onOpenEmptyStock={() => {
                      setStokTerkiniInitialFilter('EMPTY');
                      setCurrentTab('stok-terkini');
                    }}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'scan-barcode' && (
                  <ScanBarcodeView
                    products={products}
                    transactions={transactions}
                    onRefreshData={loadData}
                    onOpenPhoneScannerMode={() =>
                      setRemotePhoneMode({ active: true, sessionId: '', pin: '' })
                    }
                  />
                )}

                {currentTab === 'master' && (
                  <MasterBarangView products={products} onRefreshData={loadData} />
                )}

                {currentTab === 'stok-masuk' && (
                  <StokMasukView
                    products={products}
                    transactions={transactions}
                    onRefreshData={loadData}
                    initialProductId={restockProductId}
                  />
                )}

                {currentTab === 'keluar-non-penjualan' && (
                  <StokKeluarNonPenjualanView
                    products={products}
                    transactions={transactions}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'keluar-penjualan' && (
                  <StokKeluarPenjualanView
                    products={products}
                    batches={batches}
                    transactions={transactions}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'keluar-marketplace' && (
                  <StokKeluarMarketplaceView
                    products={products}
                    mappings={mappings}
                    batches={batches}
                    transactions={transactions}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'stok-terkini' && (
                  <StokTerkiniView
                    products={products}
                    transactions={transactions}
                    onRefreshData={loadData}
                    initialStatusFilter={stokTerkiniInitialFilter}
                    onNavigateToRestock={(pId) => {
                      setRestockProductId(pId);
                      setCurrentTab('stok-masuk');
                    }}
                  />
                )}

                {currentTab === 'stok-opname' && (
                  <StokOpnameView
                    products={products}
                    opnames={opnames}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'laporan' && (
                  <LaporanStokView
                    products={products}
                    transactions={transactions}
                    batches={batches}
                    onNavigateTab={setCurrentTab}
                    onNavigateToRestock={(pId) => {
                      setRestockProductId(pId);
                      setCurrentTab('stok-masuk');
                    }}
                    onRefreshData={loadData}
                  />
                )}

                {currentTab === 'pengaturan' && (
                  <PengaturanView
                    products={products}
                    mappings={mappings}
                    onRefreshData={loadData}
                  />
                )}
              </>
            )}
          </main>

          {/* Footer branding */}
          <footer className="mt-auto py-3.5 px-4 md:px-8 border-t border-slate-200/80 bg-white/70 backdrop-blur-xs text-center">
            <p className="text-xs text-slate-500 font-medium">
              SISTEM MONITORING STOK GUDANG &bull; Powered By : <span className="font-semibold text-slate-800">AT Digital Studio</span>
            </p>
          </footer>
        </div>
      </div>
    </div>
    </ScannerSessionProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <WarehouseApp />
        <LoginModal />
      </ToastProvider>
    </AuthProvider>
  );
}
