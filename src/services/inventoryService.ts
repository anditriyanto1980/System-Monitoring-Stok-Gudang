import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  runTransaction,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  Product,
  StockTransaction,
  ProductMapping,
  ImportBatch,
  StockOpnameSession,
  TransactionType,
  TransactionSource,
  StockOpnameItem,
} from '../types/inventory';
import { getTodayWIB } from '../utils/dateUtils';

// Helper to normalize strings for comparison (removes multiple spaces, trims, lowercases)
export function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Helper to normalize barcode strings
export function normalizeBarcode(code: string): string {
  return code.trim().replace(/\s+/g, '');
}

// Generate a valid 13-digit EAN-13 barcode (Indonesian GS1 prefix 899)
export function generateEAN13Barcode(existingBarcodes?: Set<string>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let base12 = '899';
    for (let i = 0; i < 9; i++) {
      base12 += Math.floor(Math.random() * 10).toString();
    }
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const digit = Number(base12[i]);
      sum += i % 2 === 0 ? digit : digit * 3;
    }
    const checkDigit = (10 - (sum % 10)) % 10;
    const candidate = `${base12}${checkDigit}`;
    if (!existingBarcodes || !existingBarcodes.has(candidate.toUpperCase())) {
      return candidate;
    }
  }
  return `899${Date.now().toString().slice(-10)}`;
}

// Generate human-friendly unique IDs
export function generateId(prefix: string): string {
  const timestamp = Date.now().toString(36);
  const randomStr = Math.random().toString(36).substring(2, 6);
  return `${prefix}-${timestamp}-${randomStr}`.toUpperCase();
}

/**
 * -------------------------------------------------------------
 * PRODUCTS / MASTER BARANG
 * -------------------------------------------------------------
 */

export async function getAllProducts(): Promise<Product[]> {
  try {
    const q = query(collection(db, 'products'), orderBy('name', 'asc'));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => doc.data() as Product);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

export async function createProductManual(
  name: string,
  openingStock: number = 0,
  minStock: number = 0,
  userEmail: string = 'Staff',
  barcode: string = ''
): Promise<Product> {
  const cleanName = name.trim().replace(/\s+/g, ' ');
  const normName = normalizeText(cleanName);
  const cleanBarcode = normalizeBarcode(barcode);

  if (!cleanName) {
    throw new Error('Nama barang tidak boleh kosong.');
  }
  if (cleanBarcode.length > 128) {
    throw new Error('Kode barcode maksimal 128 karakter.');
  }

  // Check duplicate name and barcode
  const all = await getAllProducts();
  const duplicate = all.find(p => p.normalizedName === normName);
  if (duplicate) {
    throw new Error(`Barang dengan nama "${cleanName}" sudah terdaftar dalam sistem.`);
  }
  if (cleanBarcode) {
    const dupBarcode = all.find(
      p => p.barcode && normalizeBarcode(p.barcode).toUpperCase() === cleanBarcode.toUpperCase()
    );
    if (dupBarcode) {
      throw new Error(`Kode barcode "${cleanBarcode}" sudah digunakan oleh barang "${dupBarcode.name}".`);
    }
  }

  const productId = generateId('PRD');
  const now = new Date().toISOString();
  const today = getTodayWIB();

  const newProduct: Product = {
    id: productId,
    name: cleanName,
    normalizedName: normName,
    ...(cleanBarcode ? { barcode: cleanBarcode } : {}),
    currentStock: Math.max(0, openingStock),
    minStock: Math.max(0, minStock),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await runTransaction(db, async (txn) => {
      const prodRef = doc(db, 'products', productId);
      txn.set(prodRef, newProduct);

      // Record opening balance transaction if > 0
      if (openingStock > 0) {
        const txId = generateId('TX-INIT');
        const txDoc: StockTransaction = {
          id: txId,
          productId,
          productName: cleanName,
          type: 'SALDO_AWAL',
          qty: openingStock,
          direction: 'IN',
          balanceAfter: openingStock,
          date: today,
          referenceNo: 'SALDO-AWAL',
          notes: 'Saldo awal master barang',
          source: 'SALDO_AWAL',
          createdBy: userEmail,
          createdAt: now,
        };
        const txRef = doc(db, 'transactions', txId);
        txn.set(txRef, txDoc);
      }
    });

    return newProduct;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `products/${productId}`);
  }
}

export interface UpdateProductStockOptions {
  newStock?: number;
  stockNote?: string;
  userEmail?: string;
  barcode?: string;
}

export async function updateProduct(
  productId: string,
  name: string,
  minStock?: number,
  isActive?: boolean,
  stockOptions?: UpdateProductStockOptions
): Promise<{ stockChanged: boolean; oldStock: number; newStock: number }> {
  const cleanName = name.trim().replace(/\s+/g, ' ');
  const normName = normalizeText(cleanName);
  const hasBarcodeEdit = stockOptions && typeof stockOptions.barcode === 'string';
  const cleanBarcode = hasBarcodeEdit ? normalizeBarcode(stockOptions!.barcode!) : '';

  if (cleanName && cleanName.length > 200) {
    throw new Error('Nama barang maksimal 200 karakter.');
  }
  if (hasBarcodeEdit && cleanBarcode.length > 128) {
    throw new Error('Kode barcode maksimal 128 karakter.');
  }

  const hasStockEdit = stockOptions && typeof stockOptions.newStock === 'number';
  if (hasStockEdit) {
    if (!Number.isFinite(stockOptions.newStock!) || stockOptions.newStock! < 0) {
      throw new Error('Qty stok barang tidak boleh kurang dari 0.');
    }
  }

  const prodRef = doc(db, 'products', productId);
  try {
    // Check duplicate name / barcode outside transaction if provided
    const preSnap = await getDoc(prodRef);
    if (!preSnap.exists()) throw new Error('Barang tidak ditemukan.');

    const preData = preSnap.data() as Product;
    const needDupCheck =
      (cleanName && normName !== preData.normalizedName) ||
      (hasBarcodeEdit && cleanBarcode && cleanBarcode.toUpperCase() !== normalizeBarcode(preData.barcode || '').toUpperCase());

    if (needDupCheck) {
      const all = await getAllProducts();
      if (cleanName && normName !== preData.normalizedName) {
        const duplicate = all.find(p => p.id !== productId && p.normalizedName === normName);
        if (duplicate) {
          throw new Error(`Nama barang "${cleanName}" sudah digunakan oleh barang lain.`);
        }
      }
      if (hasBarcodeEdit && cleanBarcode) {
        const dupBarcode = all.find(
          p =>
            p.id !== productId &&
            p.barcode &&
            normalizeBarcode(p.barcode).toUpperCase() === cleanBarcode.toUpperCase()
        );
        if (dupBarcode) {
          throw new Error(`Kode barcode "${cleanBarcode}" sudah digunakan oleh barang "${dupBarcode.name}".`);
        }
      }
    }

    let resultOldStock = preData.currentStock;
    let resultNewStock = preData.currentStock;
    let stockChanged = false;

    const now = new Date().toISOString();
    const today = getTodayWIB();

    await runTransaction(db, async (txn) => {
      const snap = await txn.get(prodRef);
      if (!snap.exists()) throw new Error('Barang tidak ditemukan.');

      const data = snap.data() as Product;
      const finalName = cleanName || data.name;
      const updates: Partial<Product> = {
        name: finalName,
        normalizedName: cleanName ? normName : data.normalizedName,
        updatedAt: now,
      };
      if (typeof minStock === 'number') updates.minStock = Math.max(0, Math.round(minStock));
      if (typeof isActive === 'boolean') updates.isActive = isActive;
      if (hasBarcodeEdit) updates.barcode = cleanBarcode;

      resultOldStock = data.currentStock;
      resultNewStock = data.currentStock;

      if (hasStockEdit) {
        const targetStock = Math.max(0, Math.round(stockOptions!.newStock!));
        if (targetStock !== data.currentStock) {
          updates.currentStock = targetStock;
          resultNewStock = targetStock;
          stockChanged = true;

          const diff = targetStock - data.currentStock;
          const diffLabel = `${diff > 0 ? '+' : ''}${diff}`;
          const customNote = stockOptions?.stockNote?.trim();
          const txNotes = customNote
            ? `${customNote} (${data.currentStock} → ${targetStock}, selisih ${diffLabel})`
            : `Edit qty manual di Master Barang: ${data.currentStock} → ${targetStock} (Selisih: ${diffLabel})`;

          const txId = generateId('TX-ADJ');
          const txDoc: StockTransaction = {
            id: txId,
            productId,
            productName: finalName,
            type: 'PENYESUAIAN_OPNAME',
            qty: Math.abs(diff),
            direction: 'ADJUST',
            balanceAfter: targetStock,
            date: today,
            referenceNo: 'EDIT-MASTER',
            notes: txNotes,
            source: 'EDIT_MASTER',
            createdBy: stockOptions?.userEmail || 'Staf Gudang',
            createdAt: now,
          };
          txn.set(doc(db, 'transactions', txId), txDoc);
        }
      }

      txn.update(prodRef, updates);
    });

    return {
      stockChanged,
      oldStock: resultOldStock,
      newStock: resultNewStock,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${productId}`);
    throw err;
  }
}

/**
 * Delete a single product and associated records
 */
export async function deleteProduct(productId: string): Promise<void> {
  return deleteMultipleProducts([productId]);
}

/**
 * Delete multiple products and their related transactions & mappings
 */
export async function deleteMultipleProducts(productIds: string[]): Promise<void> {
  if (productIds.length === 0) return;

  try {
    const idSet = new Set(productIds);

    // Fetch transactions and mappings to clean up related records
    const [allTx, allMappings] = await Promise.all([
      getAllTransactions(),
      getAllProductMappings(),
    ]);

    const txToDelete = (allTx || []).filter(t => idSet.has(t.productId));
    const mapToDelete = (allMappings || []).filter(m => idSet.has(m.targetProductId));

    const ops: Array<{ ref: any }> = [];

    // Products
    for (const pid of productIds) {
      ops.push({ ref: doc(db, 'products', pid) });
    }
    // Transactions
    for (const tx of txToDelete) {
      ops.push({ ref: doc(db, 'transactions', tx.id) });
    }
    // Mappings
    for (const m of mapToDelete) {
      ops.push({ ref: doc(db, 'product_mappings', m.id) });
    }

    // Chunk deletes into batches of 400 (Firestore limit is 500)
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const op of chunk) {
        batch.delete(op.ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'products');
  }
}

/**
 * Delete all products and their associated transactions from the database
 */
export async function deleteAllProducts(): Promise<void> {
  const allProducts = await getAllProducts();
  const allIds = (allProducts || []).map(p => p.id);
  if (allIds.length === 0) return;
  await deleteMultipleProducts(allIds);
}


/**
 * Bulk upload master items with opening balance
 */
export async function bulkUploadMasterProducts(
  items: { name: string; qty: number; barcode?: string }[],
  skipDuplicates: boolean,
  userEmail: string
): Promise<{ success: number; skipped: number; failed: number; errors: string[] }> {
  const existing = await getAllProducts();
  const existingMap = new Map<string, Product>();
  const existingBarcodes = new Set<string>();
  existing.forEach(p => {
    existingMap.set(p.normalizedName, p);
    if (p.barcode) existingBarcodes.add(normalizeBarcode(p.barcode).toUpperCase());
  });

  let success = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];

  const now = new Date().toISOString();
  const today = getTodayWIB();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const cleanName = item.name.trim().replace(/\s+/g, ' ');
    const norm = normalizeText(cleanName);
    const cleanBarcode = item.barcode ? normalizeBarcode(item.barcode) : '';

    if (!cleanName) {
      failed++;
      errors.push(`Baris ${i + 1}: Nama barang kosong.`);
      continue;
    }

    if (existingMap.has(norm)) {
      if (skipDuplicates) {
        skipped++;
      } else {
        failed++;
        errors.push(`Baris ${i + 1}: "${cleanName}" sudah ada di database.`);
      }
      continue;
    }

    if (cleanBarcode && existingBarcodes.has(cleanBarcode.toUpperCase())) {
      failed++;
      errors.push(`Baris ${i + 1}: Barcode "${cleanBarcode}" sudah digunakan barang lain.`);
      continue;
    }

    const qty = Math.max(0, item.qty || 0);
    const productId = generateId('PRD');

    try {
      await runTransaction(db, async (txn) => {
        const prodDoc: Product = {
          id: productId,
          name: cleanName,
          normalizedName: norm,
          ...(cleanBarcode ? { barcode: cleanBarcode } : {}),
          currentStock: qty,
          minStock: 0,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };

        const prodRef = doc(db, 'products', productId);
        txn.set(prodRef, prodDoc);

        if (qty > 0) {
          const txId = generateId('TX-INIT');
          const txDoc: StockTransaction = {
            id: txId,
            productId,
            productName: cleanName,
            type: 'SALDO_AWAL',
            qty,
            direction: 'IN',
            balanceAfter: qty,
            date: today,
            referenceNo: 'SALDO-AWAL-IMPORT',
            notes: 'Saldo awal dari import master file',
            source: 'SALDO_AWAL',
            createdBy: userEmail,
            createdAt: now,
          };
          const txRef = doc(db, 'transactions', txId);
          txn.set(txRef, txDoc);
        }
      });

      // Add to local map to avoid duplicate in the same file
      existingMap.set(norm, {
        id: productId,
        name: cleanName,
        normalizedName: norm,
        ...(cleanBarcode ? { barcode: cleanBarcode } : {}),
        currentStock: qty,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      if (cleanBarcode) existingBarcodes.add(cleanBarcode.toUpperCase());

      success++;
    } catch (err: any) {
      failed++;
      errors.push(`Baris ${i + 1}: Gagal menyimpan "${cleanName}" (${err?.message || 'Error'})`);
    }
  }

  return { success, skipped, failed, errors };
}

/**
 * -------------------------------------------------------------
 * STOCK TRANSACTIONS
 * -------------------------------------------------------------
 */

export async function getAllTransactions(): Promise<StockTransaction[]> {
  try {
    const q = query(collection(db, 'transactions'), orderBy('date', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => d.data() as StockTransaction);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'transactions');
  }
}

/**
 * Record Stock In (Pembelian / Penerimaan atau Retur)
 */
export async function recordStockIn(
  items: { productId: string; qty: number }[],
  date: string,
  type: 'MASUK' | 'RETUR',
  referenceNo: string = '',
  notes: string = '',
  userEmail: string,
  consignmentNo: string = ''
): Promise<void> {
  if (items.length === 0) throw new Error('Tidak ada barang yang dipilih.');
  const now = new Date().toISOString();

  try {
    await runTransaction(db, async (txn) => {
      // 1. Read all products
      const reads = await Promise.all(
        items.map(it => txn.get(doc(db, 'products', it.productId)))
      );

      // 2. Validate
      for (let i = 0; i < items.length; i++) {
        const snap = reads[i];
        if (!snap.exists()) {
          throw new Error(`Barang ID "${items[i].productId}" tidak ditemukan.`);
        }
        if (items[i].qty <= 0) {
          throw new Error(`Kuantitas untuk "${snap.data().name}" harus lebih besar dari 0.`);
        }
      }

      // 3. Write updates and transaction records
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const snap = reads[i];
        const prod = snap.data() as Product;
        const newBalance = prod.currentStock + item.qty;

        txn.update(doc(db, 'products', prod.id), {
          currentStock: newBalance,
          updatedAt: now,
        });

        const txId = generateId('TX-IN');
        const txDoc: StockTransaction = {
          id: txId,
          productId: prod.id,
          productName: prod.name,
          type: type === 'RETUR' ? 'RETUR' : 'MASUK',
          qty: item.qty,
          direction: 'IN',
          balanceAfter: newBalance,
          date,
          referenceNo: referenceNo || (type === 'RETUR' ? 'RETUR-MASUK' : 'STOK-MASUK'),
          consignmentNo: consignmentNo.trim() || undefined,
          notes: notes || (type === 'RETUR' ? 'Pengembalian / Retur Penjualan' : 'Penerimaan Stok Gudang'),
          source: type === 'RETUR' ? 'RETUR' : 'PEMBELIAN',
          createdBy: userEmail,
          createdAt: now,
        };
        txn.set(doc(db, 'transactions', txId), txDoc);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
  }
}

/**
 * Delete a stock-in or retur transaction and safely roll back the stock addition
 */
export async function deleteStockInTransaction(
  txId: string
): Promise<{ productName: string; qty: number; type: string }> {
  try {
    const txRef = doc(db, 'transactions', txId);
    const txSnap = await getDoc(txRef);

    if (!txSnap.exists()) {
      throw new Error(`Transaksi ID "${txId}" tidak ditemukan.`);
    }

    const tx = txSnap.data() as StockTransaction;

    if (tx.direction !== 'IN') {
      throw new Error('Hanya transaksi masuk / retur yang dapat dihapus melalui fitur ini.');
    }

    const prodRef = doc(db, 'products', tx.productId);
    const prodSnap = await getDoc(prodRef);

    if (!prodSnap.exists()) {
      throw new Error(`Barang "${tx.productName}" tidak ditemukan di master data.`);
    }

    const prod = prodSnap.data() as Product;

    // Check if current stock has enough to deduct back
    if (prod.currentStock < tx.qty) {
      throw new Error(
        `Tidak dapat membatalkan transaksi ini karena stok barang "${prod.name}" saat ini (${prod.currentStock} unit) kurang dari kuantitas yang akan ditarik (${tx.qty} unit). Pastikan stok mencukupi terlebih dahulu.`
      );
    }

    const newStock = prod.currentStock - tx.qty;
    const now = new Date().toISOString();

    const batch = writeBatch(db);
    batch.update(prodRef, {
      currentStock: newStock,
      updatedAt: now,
    });
    batch.delete(txRef);
    await batch.commit();

    return {
      productName: tx.productName,
      qty: tx.qty,
      type: tx.type,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}

/**
 * Update an existing stock-in or retur transaction (adjusts product physical stock accordingly)
 */
export async function updateStockInTransaction(
  txId: string,
  newDate: string,
  newProductId: string,
  newQty: number,
  newReferenceNo: string,
  newNotes: string,
  newType: 'MASUK' | 'RETUR',
  newConsignmentNo: string = ''
): Promise<void> {
  if (newQty <= 0) throw new Error('Kuantitas harus lebih besar dari 0.');

  try {
    const txRef = doc(db, 'transactions', txId);
    const txSnap = await getDoc(txRef);

    if (!txSnap.exists()) {
      throw new Error(`Transaksi ID "${txId}" tidak ditemukan.`);
    }

    const oldTx = txSnap.data() as StockTransaction;
    const now = new Date().toISOString();

    if (newProductId === oldTx.productId) {
      // Same product: calculate difference
      const prodRef = doc(db, 'products', oldTx.productId);
      const prodSnap = await getDoc(prodRef);

      if (!prodSnap.exists()) {
        throw new Error(`Barang "${oldTx.productName}" tidak ditemukan.`);
      }

      const prod = prodSnap.data() as Product;
      const diff = newQty - oldTx.qty;
      const updatedStock = prod.currentStock + diff;

      if (updatedStock < 0) {
        throw new Error(
          `Pengurangan kuantitas menyebabkan stok "${prod.name}" menjadi negatif! Tersedia: ${prod.currentStock}, Selisih pengurangan: ${Math.abs(diff)}.`
        );
      }

      const batch = writeBatch(db);
      batch.update(prodRef, {
        currentStock: updatedStock,
        updatedAt: now,
      });

      batch.update(txRef, {
        date: newDate,
        qty: newQty,
        type: newType,
        referenceNo: newReferenceNo.trim(),
        consignmentNo: newConsignmentNo.trim() || '',
        notes: newNotes.trim(),
        source: newType === 'RETUR' ? 'RETUR' : 'PEMBELIAN',
        balanceAfter: updatedStock,
      });

      await batch.commit();
    } else {
      // Product changed to a different item
      const oldProdRef = doc(db, 'products', oldTx.productId);
      const newProdRef = doc(db, 'products', newProductId);

      const [oldProdSnap, newProdSnap] = await Promise.all([
        getDoc(oldProdRef),
        getDoc(newProdRef),
      ]);

      if (!oldProdSnap.exists()) throw new Error('Barang lama tidak ditemukan.');
      if (!newProdSnap.exists()) throw new Error('Barang baru tidak ditemukan.');

      const oldProd = oldProdSnap.data() as Product;
      const newProd = newProdSnap.data() as Product;

      if (oldProd.currentStock < oldTx.qty) {
        throw new Error(
          `Stok "${oldProd.name}" saat ini (${oldProd.currentStock} unit) kurang dari kuantitas lama yang akan ditarik (${oldTx.qty} unit).`
        );
      }

      const updatedOldStock = oldProd.currentStock - oldTx.qty;
      const updatedNewStock = newProd.currentStock + newQty;

      const batch = writeBatch(db);
      batch.update(oldProdRef, {
        currentStock: updatedOldStock,
        updatedAt: now,
      });
      batch.update(newProdRef, {
        currentStock: updatedNewStock,
        updatedAt: now,
      });

      batch.update(txRef, {
        productId: newProd.id,
        productName: newProd.name,
        date: newDate,
        qty: newQty,
        type: newType,
        referenceNo: newReferenceNo.trim(),
        consignmentNo: newConsignmentNo.trim() || '',
        notes: newNotes.trim(),
        source: newType === 'RETUR' ? 'RETUR' : 'PEMBELIAN',
        balanceAfter: updatedNewStock,
      });

      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}


/**
 * Record Stock Out Non-Sales (Sample, Tester, Internal, etc.)
 * Strictly validates sufficient stock in atomic transaction.
 */
export async function recordStockOutNonSales(
  date: string,
  soNumber: string,
  items: { productId: string; qty: number }[],
  purposeNotes: string,
  userEmail: string
): Promise<void> {
  if (!soNumber.trim()) throw new Error('Nomor SO wajib diisi.');
  if (items.length === 0) throw new Error('Minimal harus ada 1 barang keluar.');
  const now = new Date().toISOString();

  try {
    await runTransaction(db, async (txn) => {
      // 1. Read all product docs
      const reads = await Promise.all(
        items.map(it => txn.get(doc(db, 'products', it.productId)))
      );

      // 2. Validate sufficient stock
      for (let i = 0; i < items.length; i++) {
        const snap = reads[i];
        if (!snap.exists()) {
          throw new Error(`Barang ID "${items[i].productId}" tidak ditemukan.`);
        }
        const prod = snap.data() as Product;
        const requested = items[i].qty;
        if (requested <= 0) {
          throw new Error(`Qty keluar untuk "${prod.name}" harus positif.`);
        }
        if (prod.currentStock < requested) {
          throw new Error(
            `Stok "${prod.name}" tidak mencukupi! Tersedia: ${prod.currentStock}, Diminta: ${requested}. Transaksi dibatalkan.`
          );
        }
      }

      // 3. Atomically decrement stock and insert transaction log
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const snap = reads[i];
        const prod = snap.data() as Product;
        const newBalance = prod.currentStock - item.qty;

        txn.update(doc(db, 'products', prod.id), {
          currentStock: newBalance,
          updatedAt: now,
        });

        const txId = generateId('TX-OUT-NON');
        const txDoc: StockTransaction = {
          id: txId,
          productId: prod.id,
          productName: prod.name,
          type: 'KELUAR_NON_PENJUALAN',
          qty: item.qty,
          direction: 'OUT',
          balanceAfter: newBalance,
          date,
          referenceNo: soNumber.trim(),
          notes: purposeNotes || 'Pengeluaran Non-Penjualan',
          source: 'NON_PENJUALAN',
          createdBy: userEmail,
          createdAt: now,
        };
        txn.set(doc(db, 'transactions', txId), txDoc);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
  }
}

/**
 * Delete a non-sales stock out transaction by SO Number and safely rollback deducted stock
 */
export async function deleteStockOutNonSalesBySo(soNumber: string): Promise<number> {
  if (!soNumber.trim()) throw new Error('Nomor SO tidak valid.');

  try {
    const [allTx, allProducts] = await Promise.all([
      getAllTransactions(),
      getAllProducts(),
    ]);

    const targetTx = (allTx || []).filter(
      (tx) => tx.type === 'KELUAR_NON_PENJUALAN' && tx.referenceNo === soNumber.trim()
    );

    if (targetTx.length === 0) {
      throw new Error(`Tidak ditemukan transaksi non-penjualan dengan nomor SO "${soNumber}".`);
    }

    const restoreMap = new Map<string, number>();
    let totalRestored = 0;

    for (const tx of targetTx) {
      if (tx.direction === 'OUT') {
        const cur = restoreMap.get(tx.productId) || 0;
        restoreMap.set(tx.productId, cur + tx.qty);
        totalRestored += tx.qty;
      }
    }

    const now = new Date().toISOString();
    const productMap = new Map((allProducts || []).map((p) => [p.id, p]));

    // Update affected products
    for (const [prodId, addQty] of restoreMap.entries()) {
      const prod = productMap.get(prodId);
      if (prod) {
        await updateDoc(doc(db, 'products', prodId), {
          currentStock: prod.currentStock + addQty,
          updatedAt: now,
        });
      }
    }

    // Delete transaction records in batches
    const CHUNK_SIZE = 400;
    for (let i = 0; i < targetTx.length; i += CHUNK_SIZE) {
      const chunk = targetTx.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const tx of chunk) {
        batch.delete(doc(db, 'transactions', tx.id));
      }
      await batch.commit();
    }

    return totalRestored;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}

/**
 * Update an existing non-sales stock out transaction (re-balances physical stock)
 */
export async function updateStockOutNonSalesBySo(
  originalSoNumber: string,
  newDate: string,
  newSoNumber: string,
  newItems: { productId: string; qty: number }[],
  newNotes: string,
  userEmail: string
): Promise<void> {
  if (!originalSoNumber.trim()) throw new Error('Nomor SO asli tidak valid.');
  if (!newSoNumber.trim()) throw new Error('Nomor SO baru wajib diisi.');
  if (newItems.length === 0) throw new Error('Minimal harus ada 1 barang keluar.');

  try {
    const [allTx, allProducts] = await Promise.all([
      getAllTransactions(),
      getAllProducts(),
    ]);

    const oldTx = (allTx || []).filter(
      (tx) => tx.type === 'KELUAR_NON_PENJUALAN' && tx.referenceNo === originalSoNumber.trim()
    );

    if (oldTx.length === 0) {
      throw new Error(`Transaksi SO "${originalSoNumber}" tidak ditemukan.`);
    }

    // Compute old returned qty per product
    const oldReturnedMap = new Map<string, number>();
    for (const tx of oldTx) {
      if (tx.direction === 'OUT') {
        const cur = oldReturnedMap.get(tx.productId) || 0;
        oldReturnedMap.set(tx.productId, cur + tx.qty);
      }
    }

    // Compute new demand per product
    const newDemandMap = new Map<string, number>();
    for (const it of newItems) {
      if (it.qty <= 0) throw new Error('Kuantitas keluar harus lebih dari 0.');
      const cur = newDemandMap.get(it.productId) || 0;
      newDemandMap.set(it.productId, cur + it.qty);
    }

    const productMap = new Map((allProducts || []).map((p) => [p.id, p]));
    const allInvolvedProdIds = new Set([...oldReturnedMap.keys(), ...newDemandMap.keys()]);

    // Validate sufficient stock considering old returned qty
    for (const pid of allInvolvedProdIds) {
      const prod = productMap.get(pid);
      if (!prod) throw new Error(`Barang ID "${pid}" tidak ditemukan.`);

      const oldReturned = oldReturnedMap.get(pid) || 0;
      const newDemand = newDemandMap.get(pid) || 0;
      const netEffectiveStock = prod.currentStock + oldReturned;

      if (netEffectiveStock < newDemand) {
        throw new Error(
          `Stok "${prod.name}" tidak mencukupi untuk perubahan ini! Tersedia setelah koreksi: ${netEffectiveStock}, Diminta: ${newDemand}.`
        );
      }
    }

    const now = new Date().toISOString();

    // 1. Update product stocks
    for (const pid of allInvolvedProdIds) {
      const prod = productMap.get(pid)!;
      const oldReturned = oldReturnedMap.get(pid) || 0;
      const newDemand = newDemandMap.get(pid) || 0;
      const updatedStock = prod.currentStock + oldReturned - newDemand;

      await updateDoc(doc(db, 'products', pid), {
        currentStock: updatedStock,
        updatedAt: now,
      });
    }

    // 2. Delete old transactions
    const CHUNK_SIZE = 400;
    for (let i = 0; i < oldTx.length; i += CHUNK_SIZE) {
      const chunk = oldTx.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const tx of chunk) {
        batch.delete(doc(db, 'transactions', tx.id));
      }
      await batch.commit();
    }

    // 3. Write new transactions
    const writeTxBatch = writeBatch(db);
    for (const it of newItems) {
      const prod = productMap.get(it.productId)!;
      const oldReturned = oldReturnedMap.get(it.productId) || 0;
      const newDemand = newDemandMap.get(it.productId) || 0;
      const finalBal = prod.currentStock + oldReturned - newDemand;

      const txId = generateId('TX-OUT-NON');
      const txDoc: StockTransaction = {
        id: txId,
        productId: prod.id,
        productName: prod.name,
        type: 'KELUAR_NON_PENJUALAN',
        qty: it.qty,
        direction: 'OUT',
        balanceAfter: finalBal,
        date: newDate,
        referenceNo: newSoNumber.trim(),
        notes: newNotes.trim() || 'Pengeluaran Non-Penjualan (Diedit)',
        source: 'NON_PENJUALAN',
        createdBy: userEmail,
        createdAt: now,
      };
      writeTxBatch.set(doc(db, 'transactions', txId), txDoc);
    }
    await writeTxBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}


/**
 * Record Marketplace / Sales Upload (Shopee, TikTok, or General Sales)
 * Centralized stock deduction with atomic guarantee and duplicate batch logging
 */
export async function recordSalesStockOutBatch(
  platform: 'SHOPEE' | 'TIKTOK' | 'PENJUALAN_LAIN',
  transactionDate: string,
  items: { productId: string; productName: string; qty: number; orderId?: string }[],
  fileName: string,
  userEmail: string
): Promise<{ batchId: string; totalQty: number }> {
  if (items.length === 0) throw new Error('Tidak ada item valid untuk diproses.');

  const now = new Date().toISOString();
  const batchId = generateId(`BATCH-${platform}`);

  // Group by productId to test total demanded stock per product
  const demandByProduct = new Map<string, number>();
  items.forEach(it => {
    demandByProduct.set(it.productId, (demandByProduct.get(it.productId) || 0) + it.qty);
  });

  const uniqueProductIds = Array.from(demandByProduct.keys());

  try {
    await runTransaction(db, async (txn) => {
      // 1. Read all involved products
      const reads = await Promise.all(
        uniqueProductIds.map(pid => txn.get(doc(db, 'products', pid)))
      );

      // 2. Validate stock sufficiency for aggregated demand
      for (let i = 0; i < uniqueProductIds.length; i++) {
        const snap = reads[i];
        const pid = uniqueProductIds[i];
        if (!snap.exists()) {
          throw new Error(`Barang ID "${pid}" tidak ditemukan di master.`);
        }
        const prod = snap.data() as Product;
        const totalDemanded = demandByProduct.get(pid)!;

        if (prod.currentStock < totalDemanded) {
          throw new Error(
            `Stok barang "${prod.name}" tidak mencukupi untuk seluruh pesanan! ` +
            `Tersedia di gudang: ${prod.currentStock}, Total diminta dalam file: ${totalDemanded}. ` +
            `Silakan perbaiki file atau lakukan stok masuk terlebih dahulu.`
          );
        }
      }

      // Track running balance in transaction for each product
      const runningBalance = new Map<string, number>();
      reads.forEach(snap => {
        const prod = snap.data() as Product;
        runningBalance.set(prod.id, prod.currentStock);
      });

      // Determine transaction type and source label
      let txType: TransactionType = 'KELUAR_PENJUALAN';
      let txSource: TransactionSource = 'PENJUALAN_LAIN';
      if (platform === 'SHOPEE') {
        txType = 'KELUAR_SHOPEE';
        txSource = 'SHOPEE';
      } else if (platform === 'TIKTOK') {
        txType = 'KELUAR_TIKTOK';
        txSource = 'TIKTOK';
      }

      let grandTotalQty = 0;

      // 3. Write individual transactions
      for (const item of items) {
        grandTotalQty += item.qty;
        const cur = runningBalance.get(item.productId)!;
        const newBal = cur - item.qty;
        runningBalance.set(item.productId, newBal);

        const txId = generateId(`TX-OUT-${platform.substring(0, 3)}`);
        const txDoc: StockTransaction = {
          id: txId,
          productId: item.productId,
          productName: item.productName,
          type: txType,
          qty: item.qty,
          direction: 'OUT',
          balanceAfter: newBal,
          date: transactionDate,
          referenceNo: item.orderId || batchId,
          notes: `Upload Penjualan ${platform}${item.orderId ? ` (Pesanan: ${item.orderId})` : ''}`,
          source: txSource,
          batchId,
          createdBy: userEmail,
          createdAt: now,
        };
        txn.set(doc(db, 'transactions', txId), txDoc);
      }

      // 4. Update master product stock to the final running balances
      for (const pid of uniqueProductIds) {
        txn.update(doc(db, 'products', pid), {
          currentStock: runningBalance.get(pid)!,
          updatedAt: now,
        });
      }

      // 5. Save ImportBatch record for duplicate prevention and history
      const batchDoc: ImportBatch = {
        id: batchId,
        platform,
        transactionDate,
        importedAt: now,
        itemCount: items.length,
        totalQty: grandTotalQty,
        status: 'SUCCESS',
        fileName,
        createdBy: userEmail,
      };
      txn.set(doc(db, 'import_batches', batchId), batchDoc);
    });

    const totalQty = items.reduce((acc, cur) => acc + cur.qty, 0);
    return { batchId, totalQty };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
  }
}

/**
 * -------------------------------------------------------------
 * IMPORT BATCHES & DUPLICATE CHECKS
 * -------------------------------------------------------------
 */

export async function getAllImportBatches(): Promise<ImportBatch[]> {
  try {
    const q = query(collection(db, 'import_batches'), orderBy('importedAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => d.data() as ImportBatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'import_batches');
    return [];
  }
}

/**
 * Fetch all stock transactions belonging to a specific batch ID
 */
export async function getTransactionsByBatchId(batchId: string): Promise<StockTransaction[]> {
  try {
    const q = query(collection(db, 'transactions'), where('batchId', '==', batchId));
    const snap = await getDocs(q);
    const results = snap.docs.map(d => d.data() as StockTransaction);
    // Sort in memory by orderId/referenceNo, then productName
    return results.sort((a, b) => {
      const refA = a.referenceNo || '';
      const refB = b.referenceNo || '';
      return refA.localeCompare(refB) || a.productName.localeCompare(b.productName);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'transactions');
    return [];
  }
}

/**
 * Check if a batch on the same date and platform was imported recently
 */
export async function checkPotentialDuplicateBatch(
  platform: string,
  transactionDate: string,
  fileName: string
): Promise<ImportBatch | null> {
  const batches = await getAllImportBatches();
  const match = batches.find(
    b =>
      b.platform.toUpperCase() === platform.toUpperCase() &&
      b.transactionDate === transactionDate &&
      b.fileName.toLowerCase() === fileName.toLowerCase()
  );
  return match || null;
}

export interface DeleteDailyReportResult {
  date: string;
  platform: string;
  deletedBatchesCount: number;
  deletedTxCount: number;
  totalRestoredQty: number;
  affectedProductsCount: number;
  batchIds: string[];
}

/**
 * Delete all marketplace stock-out reports/batches for a specific date (and optional platform)
 * and safely roll back the deducted stock to master products so it can be re-uploaded.
 */
export async function deleteMarketplaceDailyReportByDate(
  date: string,
  platform: 'SHOPEE' | 'TIKTOK' | 'ALL' = 'ALL'
): Promise<DeleteDailyReportResult> {
  try {
    const [allBatches, allTx, allProducts] = await Promise.all([
      getAllImportBatches(),
      getAllTransactions(),
      getAllProducts(),
    ]);

    // 1. Filter target batches
    const targetBatches = (allBatches || []).filter((b) => {
      const matchDate = b.transactionDate === date;
      const isMarketplace = b.platform === 'SHOPEE' || b.platform === 'TIKTOK';
      if (!matchDate || !isMarketplace) return false;
      if (platform === 'ALL') return true;
      return b.platform === platform;
    });

    const targetBatchIds = new Set(targetBatches.map((b) => b.id));

    // 2. Filter matching transactions (either by batchId OR by date + marketplace source)
    const targetTx = (allTx || []).filter((tx) => {
      const isTargetBatch = !!(tx.batchId && targetBatchIds.has(tx.batchId));
      const isMatchingDateAndSource =
        tx.date === date &&
        (platform === 'ALL'
          ? tx.source === 'SHOPEE' || tx.source === 'TIKTOK' || tx.type === 'KELUAR_SHOPEE' || tx.type === 'KELUAR_TIKTOK'
          : tx.source === platform || (platform === 'SHOPEE' ? tx.type === 'KELUAR_SHOPEE' : tx.type === 'KELUAR_TIKTOK'));

      return isTargetBatch || isMatchingDateAndSource;
    });

    if (targetBatches.length === 0 && targetTx.length === 0) {
      throw new Error(`Tidak ditemukan laporan penjualan marketplace pada tanggal ${date}.`);
    }

    // 3. Compute quantity to restore per product
    const restoreQtyMap = new Map<string, number>();
    let totalRestoredQty = 0;

    for (const tx of targetTx) {
      if (tx.direction === 'OUT') {
        const cur = restoreQtyMap.get(tx.productId) || 0;
        restoreQtyMap.set(tx.productId, cur + tx.qty);
        totalRestoredQty += tx.qty;
      }
    }

    const now = new Date().toISOString();
    const productMap = new Map((allProducts || []).map((p) => [p.id, p]));

    // 4. Update affected products to restore their stock
    for (const [prodId, addQty] of restoreQtyMap.entries()) {
      const prod = productMap.get(prodId);
      if (prod) {
        const newStock = prod.currentStock + addQty;
        await updateDoc(doc(db, 'products', prodId), {
          currentStock: newStock,
          updatedAt: now,
        });
      }
    }

    // 5. Delete transactions in chunks of 400
    const CHUNK_SIZE = 400;
    for (let i = 0; i < targetTx.length; i += CHUNK_SIZE) {
      const chunk = targetTx.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const tx of chunk) {
        batch.delete(doc(db, 'transactions', tx.id));
      }
      await batch.commit();
    }

    // 6. Delete batches in chunks of 400
    for (let i = 0; i < targetBatches.length; i += CHUNK_SIZE) {
      const chunk = targetBatches.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const b of chunk) {
        batch.delete(doc(db, 'import_batches', b.id));
      }
      await batch.commit();
    }

    return {
      date,
      platform,
      deletedBatchesCount: targetBatches.length,
      deletedTxCount: targetTx.length,
      totalRestoredQty,
      affectedProductsCount: restoreQtyMap.size,
      batchIds: Array.from(targetBatchIds),
    };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}

/**
 * Delete a single import batch and rollback its stock deductions
 */
export async function deleteSingleImportBatch(batchId: string): Promise<number> {
  try {
    const [allBatches, allTx, allProducts] = await Promise.all([
      getAllImportBatches(),
      getAllTransactions(),
      getAllProducts(),
    ]);

    const targetTx = (allTx || []).filter((tx) => tx.batchId === batchId);
    const restoreQtyMap = new Map<string, number>();
    let totalRestoredQty = 0;

    for (const tx of targetTx) {
      if (tx.direction === 'OUT') {
        const cur = restoreQtyMap.get(tx.productId) || 0;
        restoreQtyMap.set(tx.productId, cur + tx.qty);
        totalRestoredQty += tx.qty;
      }
    }

    const now = new Date().toISOString();
    const productMap = new Map((allProducts || []).map((p) => [p.id, p]));

    for (const [prodId, addQty] of restoreQtyMap.entries()) {
      const prod = productMap.get(prodId);
      if (prod) {
        await updateDoc(doc(db, 'products', prodId), {
          currentStock: prod.currentStock + addQty,
          updatedAt: now,
        });
      }
    }

    // Delete transactions
    const CHUNK_SIZE = 400;
    for (let i = 0; i < targetTx.length; i += CHUNK_SIZE) {
      const chunk = targetTx.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const tx of chunk) {
        batch.delete(doc(db, 'transactions', tx.id));
      }
      await batch.commit();
    }

    // Delete batch doc
    await deleteDoc(doc(db, 'import_batches', batchId));

    return totalRestoredQty;
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, 'import_batches');
    throw err;
  }
}

export interface EditBatchItemInput {
  id?: string;
  productId: string;
  qty: number;
  referenceNo?: string;
  notes?: string;
}

/**
 * Fast-path update for batch metadata only (transactionDate and fileName).
 * Updates import_batches/{batchId} and syncs date on all transactions in that batch.
 */
export async function updateImportBatchMetadata(
  batchId: string,
  newDate: string,
  newFileName: string
): Promise<{ updatedTxCount: number }> {
  const cleanDate = newDate.trim();
  const cleanFileName = newFileName.trim();

  if (!cleanDate || cleanDate.length > 32) {
    throw new Error('Tanggal transaksi tidak valid.');
  }
  if (!cleanFileName || cleanFileName.length > 200) {
    throw new Error('Nama file harus diisi (maksimal 200 karakter).');
  }

  try {
    const batchRef = doc(db, 'import_batches', batchId);
    const batchSnap = await getDoc(batchRef);
    if (!batchSnap.exists()) {
      throw new Error('Data batch tidak ditemukan di sistem.');
    }

    const existingBatch = batchSnap.data() as ImportBatch;
    const existingTx = await getTransactionsByBatchId(batchId);

    // Update date on all transactions belonging to this batch if date changed
    if (existingBatch.transactionDate !== cleanDate && existingTx.length > 0) {
      const CHUNK_SIZE = 400;
      for (let i = 0; i < existingTx.length; i += CHUNK_SIZE) {
        const chunk = existingTx.slice(i, i + CHUNK_SIZE);
        const wb = writeBatch(db);
        for (const tx of chunk) {
          wb.update(doc(db, 'transactions', tx.id), {
            date: cleanDate,
          });
        }
        await wb.commit();
      }
    }

    await updateDoc(batchRef, {
      transactionDate: cleanDate,
      fileName: cleanFileName,
    });

    return { updatedTxCount: existingTx.length };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, `import_batches/${batchId}`);
    throw err;
  }
}

/**
 * Full update for an imported sales batch (metadata + item edits/additions/deletions).
 * Automatically calculates net stock deltas, validates non-negative stock, updates products,
 * syncs transactions in chunked batches, and updates the import_batches summary document.
 */
export async function updateImportBatchFull(
  batchId: string,
  newDate: string,
  newFileName: string,
  editedRows: EditBatchItemInput[],
  userEmail: string
): Promise<{ itemCount: number; totalQty: number; affectedProductsCount: number }> {
  const cleanDate = newDate.trim();
  const cleanFileName = newFileName.trim();

  if (!cleanDate || cleanDate.length > 32) {
    throw new Error('Tanggal transaksi tidak valid.');
  }
  if (!cleanFileName || cleanFileName.length > 200) {
    throw new Error('Nama file harus diisi (maksimal 200 karakter).');
  }
  if (!editedRows || editedRows.length === 0) {
    throw new Error('Minimal harus ada 1 item barang dalam batch. Gunakan fitur Hapus Batch jika ingin membatalkan seluruh batch.');
  }

  for (let i = 0; i < editedRows.length; i++) {
    const row = editedRows[i];
    if (!row.productId) {
      throw new Error(`Baris ke-${i + 1} belum memilih produk.`);
    }
    if (!Number.isFinite(row.qty) || row.qty <= 0) {
      throw new Error(`Qty pada baris ke-${i + 1} harus lebih besar dari 0.`);
    }
  }

  try {
    const batchRef = doc(db, 'import_batches', batchId);
    const [batchSnap, existingTx, allProducts] = await Promise.all([
      getDoc(batchRef),
      getTransactionsByBatchId(batchId),
      getAllProducts(),
    ]);

    if (!batchSnap.exists()) {
      throw new Error('Data batch tidak ditemukan di sistem.');
    }

    const batchData = batchSnap.data() as ImportBatch;
    const productMap = new Map<string, Product>((allProducts || []).map((p) => [p.id, p]));

    // Validate all selected products exist
    for (const row of editedRows) {
      if (!productMap.has(row.productId)) {
        throw new Error(`Produk dengan ID "${row.productId}" tidak ditemukan di Master Barang.`);
      }
    }

    // Calculate old vs new deducted qty per product
    const oldQtyByProduct = new Map<string, number>();
    for (const tx of existingTx) {
      if (tx.direction === 'OUT') {
        oldQtyByProduct.set(tx.productId, (oldQtyByProduct.get(tx.productId) || 0) + tx.qty);
      }
    }

    const newQtyByProduct = new Map<string, number>();
    for (const row of editedRows) {
      const cleanQty = Math.round(row.qty);
      newQtyByProduct.set(row.productId, (newQtyByProduct.get(row.productId) || 0) + cleanQty);
    }

    // Collect all affected products and validate no stock goes negative
    const allAffectedProductIds = new Set<string>([
      ...oldQtyByProduct.keys(),
      ...newQtyByProduct.keys(),
    ]);

    const finalStockMap = new Map<string, number>();
    const productsToUpdate: Array<{ id: string; newStock: number }> = [];

    for (const pid of allAffectedProductIds) {
      const prod = productMap.get(pid);
      if (!prod) continue;

      const oldQty = oldQtyByProduct.get(pid) || 0;
      const newQty = newQtyByProduct.get(pid) || 0;
      const availableStock = prod.currentStock + oldQty;

      if (availableStock < newQty) {
        throw new Error(
          `Stok barang "${prod.name}" tidak mencukupi! ` +
            `Stok tersedia (termasuk alokasi batch lama): ${availableStock}, ` +
            `total dibutuhkan setelah edit: ${newQty}.`
        );
      }

      const finalStock = availableStock - newQty;
      finalStockMap.set(pid, finalStock);

      if (finalStock !== prod.currentStock) {
        productsToUpdate.push({ id: pid, newStock: finalStock });
      }
    }

    // Determine transaction type & source based on platform
    let txType: TransactionType = 'KELUAR_PENJUALAN';
    let txSource: TransactionSource = 'PENJUALAN_LAIN';
    const upperPlatform = (batchData.platform || '').toUpperCase();
    if (upperPlatform === 'SHOPEE') {
      txType = 'KELUAR_SHOPEE';
      txSource = 'SHOPEE';
    } else if (upperPlatform === 'TIKTOK') {
      txType = 'KELUAR_TIKTOK';
      txSource = 'TIKTOK';
    }

    const now = new Date().toISOString();
    const existingTxMap = new Map<string, StockTransaction>(existingTx.map((t) => [t.id, t]));
    const keptTxIds = new Set<string>();

    // Prepare chunked Firestore operations
    type BatchOp =
      | { kind: 'updateProduct'; id: string; newStock: number }
      | { kind: 'updateTx'; id: string; data: Partial<StockTransaction> }
      | { kind: 'setTx'; id: string; data: StockTransaction }
      | { kind: 'deleteTx'; id: string };

    const ops: BatchOp[] = [];

    // 1. Product stock updates
    for (const pUpd of productsToUpdate) {
      ops.push({ kind: 'updateProduct', id: pUpd.id, newStock: pUpd.newStock });
    }

    // 2. Transaction updates and creations
    let grandTotalQty = 0;
    for (const row of editedRows) {
      const cleanQty = Math.round(row.qty);
      grandTotalQty += cleanQty;

      const prod = productMap.get(row.productId)!;
      const refNo = (row.referenceNo || '').trim() || batchId;
      const cleanNotes =
        (row.notes || '').trim() ||
        `Upload Penjualan ${batchData.platform}${refNo && refNo !== batchId ? ` (Pesanan: ${refNo})` : ''}`;
      const balAfter = finalStockMap.get(row.productId) ?? prod.currentStock;

      if (row.id && existingTxMap.has(row.id)) {
        keptTxIds.add(row.id);
        const orig = existingTxMap.get(row.id)!;
        const hasRowChanged =
          orig.productId !== row.productId ||
          orig.productName !== prod.name ||
          orig.qty !== cleanQty ||
          orig.date !== cleanDate ||
          (orig.referenceNo || '') !== refNo ||
          (orig.notes || '') !== cleanNotes;

        if (hasRowChanged) {
          ops.push({
            kind: 'updateTx',
            id: orig.id,
            data: {
              productId: row.productId,
              productName: prod.name,
              qty: cleanQty,
              date: cleanDate,
              referenceNo: refNo,
              notes: cleanNotes,
              balanceAfter: balAfter,
            },
          });
        }
      } else {
        const newTxId = generateId(`TX-OUT-${upperPlatform.substring(0, 3) || 'SLS'}`);
        const newTxDoc: StockTransaction = {
          id: newTxId,
          productId: row.productId,
          productName: prod.name,
          type: txType,
          qty: cleanQty,
          direction: 'OUT',
          balanceAfter: balAfter,
          date: cleanDate,
          referenceNo: refNo,
          notes: cleanNotes,
          source: txSource,
          batchId,
          createdBy: userEmail,
          createdAt: now,
        };
        ops.push({ kind: 'setTx', id: newTxId, data: newTxDoc });
      }
    }

    // 3. Transaction deletions
    for (const orig of existingTx) {
      if (!keptTxIds.has(orig.id)) {
        ops.push({ kind: 'deleteTx', id: orig.id });
      }
    }

    // Commit all operations in safe chunks of 400
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      const wb = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === 'updateProduct') {
          wb.update(doc(db, 'products', op.id), {
            currentStock: op.newStock,
            updatedAt: now,
          });
        } else if (op.kind === 'updateTx') {
          wb.update(doc(db, 'transactions', op.id), op.data);
        } else if (op.kind === 'setTx') {
          wb.set(doc(db, 'transactions', op.id), op.data);
        } else if (op.kind === 'deleteTx') {
          wb.delete(doc(db, 'transactions', op.id));
        }
      }
      await wb.commit();
    }

    // 4. Update batch summary document
    await updateDoc(batchRef, {
      transactionDate: cleanDate,
      fileName: cleanFileName,
      itemCount: editedRows.length,
      totalQty: grandTotalQty,
    });

    return {
      itemCount: editedRows.length,
      totalQty: grandTotalQty,
      affectedProductsCount: productsToUpdate.length,
    };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.WRITE, `import_batches/${batchId}`);
    throw err;
  }
}


/**
 * -------------------------------------------------------------
 * PRODUCT MAPPINGS (ALIASES FOR SHOPEE & TIKTOK)
 * -------------------------------------------------------------
 */

export async function getAllProductMappings(): Promise<ProductMapping[]> {
  try {
    const snap = await getDocs(collection(db, 'product_mappings'));
    return snap.docs.map(d => d.data() as ProductMapping);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'product_mappings');
  }
}

export async function saveProductMapping(
  marketplace: 'SHOPEE' | 'TIKTOK',
  rawName: string,
  targetProductId: string,
  targetProductName: string
): Promise<ProductMapping> {
  const cleanRaw = rawName.trim().replace(/\s+/g, ' ');
  const normRaw = normalizeText(cleanRaw);

  const mappingId = generateId(`MAP-${marketplace}`);
  const now = new Date().toISOString();

  const mapping: ProductMapping = {
    id: mappingId,
    marketplace,
    rawName: cleanRaw,
    normalizedRawName: normRaw,
    targetProductId,
    targetProductName,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'product_mappings', mappingId), mapping);
    return mapping;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `product_mappings/${mappingId}`);
  }
}

export async function deleteProductMapping(mappingId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'product_mappings', mappingId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `product_mappings/${mappingId}`);
  }
}

/**
 * -------------------------------------------------------------
 * STOCK OPNAME
 * -------------------------------------------------------------
 */

export async function getAllStockOpnames(): Promise<StockOpnameSession[]> {
  try {
    const q = query(collection(db, 'stock_opname'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    return snap.docs.map(d => d.data() as StockOpnameSession);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stock_opname');
  }
}

export async function saveStockOpnameDraft(
  opnameId: string,
  date: string,
  items: StockOpnameItem[],
  notes: string,
  userEmail: string
): Promise<string> {
  const id = opnameId || generateId('OPN');
  const now = new Date().toISOString();

  const totalDiff = items.reduce((sum, item) => sum + item.difference, 0);

  const session: StockOpnameSession = {
    id,
    date,
    status: 'DRAFT',
    createdBy: userEmail,
    items,
    totalDifference: totalDiff,
    notes,
    createdAt: now,
  };

  try {
    await setDoc(doc(db, 'stock_opname', id), session);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stock_opname/${id}`);
  }
}

export async function confirmStockOpnameAdjustment(
  opnameId: string,
  date: string,
  items: StockOpnameItem[],
  notes: string,
  userEmail: string
): Promise<void> {
  const id = opnameId || generateId('OPN');
  const now = new Date().toISOString();

  try {
    await runTransaction(db, async (txn) => {
      // 1. Read all items
      const reads = await Promise.all(
        items.map(it => txn.get(doc(db, 'products', it.productId)))
      );

      // 2. Apply adjustments
      let totalDiff = 0;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const snap = reads[i];
        if (!snap.exists()) continue;

        const currentInDb = snap.data().currentStock;
        // recalculate difference against live system stock
        const liveDifference = item.physicalStock - currentInDb;
        totalDiff += liveDifference;

        if (liveDifference !== 0) {
          // Update master product stock to the verified physical count
          txn.update(doc(db, 'products', item.productId), {
            currentStock: item.physicalStock,
            updatedAt: now,
          });

          // Record adjustment transaction
          const txId = generateId('TX-OPN');
          const txDoc: StockTransaction = {
            id: txId,
            productId: item.productId,
            productName: item.productName,
            type: 'PENYESUAIAN_OPNAME',
            qty: Math.abs(liveDifference),
            direction: 'ADJUST',
            balanceAfter: item.physicalStock,
            date,
            referenceNo: id,
            notes: `Penyesuaian Opname: Fisik ${item.physicalStock}, Sistem ${currentInDb} (Selisih: ${liveDifference > 0 ? '+' : ''}${liveDifference})`,
            source: 'OPNAME',
            createdBy: userEmail,
            createdAt: now,
          };
          txn.set(doc(db, 'transactions', txId), txDoc);
        }
      }

      // 3. Mark session as CONFIRMED
      const sessionDoc: StockOpnameSession = {
        id,
        date,
        status: 'CONFIRMED',
        createdBy: userEmail,
        items,
        totalDifference: totalDiff,
        notes: notes || 'Stok Opname Selesai & Disesuaikan',
        createdAt: now,
      };
      txn.set(doc(db, 'stock_opname', id), sessionDoc);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stock_opname/${id}`);
  }
}

/**
 * -------------------------------------------------------------
 * DATA CONSISTENCY CHECKER (SYSTEM AUDIT)
 * -------------------------------------------------------------
 */

export interface ConsistencyCheckResult {
  productId: string;
  productName: string;
  dbStock: number;
  calculatedStock: number;
  isConsistent: boolean;
  totalIn: number;
  totalOut: number;
  totalAdjust: number;
  transactionCount: number;
}

export async function checkInventoryConsistency(): Promise<ConsistencyCheckResult[]> {
  const [products, transactions] = await Promise.all([
    getAllProducts(),
    getAllTransactions(),
  ]);

  const results: ConsistencyCheckResult[] = [];

  for (const prod of products) {
    const prodTx = transactions.filter(t => t.productId === prod.id);

    let totalIn = 0;
    let totalOut = 0;
    let totalAdjust = 0;

    // Sort ascending by date & createdAt to reconstruct running ledger
    const sorted = [...prodTx].sort((a, b) => {
      if (a.date === b.date) {
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      }
      return a.date.localeCompare(b.date);
    });

    let running = 0;
    for (const tx of sorted) {
      if (tx.type === 'SALDO_AWAL' || tx.type === 'MASUK' || tx.type === 'RETUR') {
        totalIn += tx.qty;
        running += tx.qty;
      } else if (
        tx.type === 'KELUAR_SHOPEE' ||
        tx.type === 'KELUAR_TIKTOK' ||
        tx.type === 'KELUAR_PENJUALAN' ||
        tx.type === 'KELUAR_NON_PENJUALAN'
      ) {
        totalOut += tx.qty;
        running -= tx.qty;
      } else if (tx.type === 'PENYESUAIAN_OPNAME') {
        // balanceAfter represents exact stock after adjustment
        const delta = tx.balanceAfter - running;
        totalAdjust += delta;
        running = tx.balanceAfter;
      }
    }

    results.push({
      productId: prod.id,
      productName: prod.name,
      dbStock: prod.currentStock,
      calculatedStock: running,
      isConsistent: prod.currentStock === running,
      totalIn,
      totalOut,
      totalAdjust,
      transactionCount: prodTx.length,
    });
  }

  return results;
}

/**
 * -------------------------------------------------------------
 * BARCODE ASSIGNMENT & POS SCANNER TRANSACTIONS
 * -------------------------------------------------------------
 */

export async function assignProductBarcode(
  productId: string,
  barcode: string
): Promise<string> {
  const cleanBarcode = normalizeBarcode(barcode);
  if (!cleanBarcode) {
    throw new Error('Kode barcode tidak boleh kosong.');
  }
  if (cleanBarcode.length > 128) {
    throw new Error('Kode barcode maksimal 128 karakter.');
  }

  const all = await getAllProducts();
  const dup = all.find(
    (p) =>
      p.id !== productId &&
      p.barcode &&
      normalizeBarcode(p.barcode).toUpperCase() === cleanBarcode.toUpperCase()
  );
  if (dup) {
    throw new Error(`Kode barcode "${cleanBarcode}" sudah terdaftar pada barang "${dup.name}".`);
  }

  const prodRef = doc(db, 'products', productId);
  try {
    await updateDoc(prodRef, {
      barcode: cleanBarcode,
      updatedAt: new Date().toISOString(),
    });
    return cleanBarcode;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${productId}`);
    throw err;
  }
}

export type BarcodeScanMode =
  | 'KELUAR_PENJUALAN'
  | 'KELUAR_SHOPEE'
  | 'KELUAR_TIKTOK'
  | 'KELUAR_NON_PENJUALAN'
  | 'MASUK'
  | 'RETUR';

export interface BarcodeScanItemInput {
  productId: string;
  qty: number;
  inputMethod?: 'SCAN' | 'MANUAL';
}

export async function recordBarcodeScanTransaction(params: {
  mode: BarcodeScanMode;
  date: string;
  referenceNo: string;
  notes?: string;
  items: BarcodeScanItemInput[];
  userEmail: string;
}): Promise<{ transactions: StockTransaction[]; totalQty: number }> {
  const { mode, date, referenceNo, notes = '', items, userEmail } = params;

  if (!items || items.length === 0) {
    throw new Error('Keranjang scan masih kosong. Scan atau pilih minimal 1 barang.');
  }

  const isIncoming = mode === 'MASUK' || mode === 'RETUR';
  const direction: 'IN' | 'OUT' = isIncoming ? 'IN' : 'OUT';

  const sourceMap: Record<BarcodeScanMode, TransactionSource> = {
    MASUK: 'PEMBELIAN',
    RETUR: 'RETUR',
    KELUAR_PENJUALAN: 'PENJUALAN_LAIN',
    KELUAR_SHOPEE: 'SHOPEE',
    KELUAR_TIKTOK: 'TIKTOK',
    KELUAR_NON_PENJUALAN: 'NON_PENJUALAN',
  };

  const defaultNoteMap: Record<BarcodeScanMode, string> = {
    MASUK: 'Stok Masuk via Scan Barcode',
    RETUR: 'Retur Masuk via Scan Barcode',
    KELUAR_PENJUALAN: 'Penjualan Kasir via Scan Barcode',
    KELUAR_SHOPEE: 'Pengeluaran Shopee via Scan Barcode',
    KELUAR_TIKTOK: 'Pengeluaran TikTok via Scan Barcode',
    KELUAR_NON_PENJUALAN: 'Pengeluaran Non-Penjualan via Scan Barcode',
  };

  const prefixMap: Record<BarcodeScanMode, string> = {
    MASUK: 'TX-SCAN-IN',
    RETUR: 'TX-SCAN-RET',
    KELUAR_PENJUALAN: 'TX-SCAN-POS',
    KELUAR_SHOPEE: 'TX-SCAN-SHP',
    KELUAR_TIKTOK: 'TX-SCAN-TTK',
    KELUAR_NON_PENJUALAN: 'TX-SCAN-NON',
  };

  // Aggregate quantities per productId so duplicate lines validate cleanly
  const aggregated = new Map<string, { qty: number; hasManual: boolean; hasScan: boolean }>();
  for (const item of items) {
    const cleanQty = Math.round(item.qty);
    if (!Number.isFinite(cleanQty) || cleanQty <= 0) {
      throw new Error('Kuantitas setiap barang harus lebih besar dari 0.');
    }
    const cur = aggregated.get(item.productId) || { qty: 0, hasManual: false, hasScan: false };
    cur.qty += cleanQty;
    if (item.inputMethod === 'MANUAL') cur.hasManual = true;
    else cur.hasScan = true;
    aggregated.set(item.productId, cur);
  }

  const uniqueIds = Array.from(aggregated.keys());
  const now = new Date().toISOString();
  const cleanRef = referenceNo.trim() || generateId(isIncoming ? 'SCAN-IN' : 'SCAN-OUT');
  const createdTransactions: StockTransaction[] = [];

  try {
    await runTransaction(db, async (txn) => {
      // 1. Read all involved products atomically
      const reads = await Promise.all(
        uniqueIds.map((pid) => txn.get(doc(db, 'products', pid)))
      );

      // 2. Validate existence and stock sufficiency for OUT modes
      for (let i = 0; i < uniqueIds.length; i++) {
        const snap = reads[i];
        const pid = uniqueIds[i];
        if (!snap.exists()) {
          throw new Error(`Barang ID "${pid}" tidak ditemukan di Master Barang.`);
        }
        const prod = snap.data() as Product;
        const requested = aggregated.get(pid)!.qty;
        if (!isIncoming && prod.currentStock < requested) {
          throw new Error(
            `Stok "${prod.name}" tidak mencukupi! Tersedia: ${prod.currentStock}, Diminta: ${requested}.`
          );
        }
      }

      // 3. Apply stock updates and insert transaction records
      for (let i = 0; i < uniqueIds.length; i++) {
        const snap = reads[i];
        const prod = snap.data() as Product;
        const entry = aggregated.get(prod.id)!;
        const newBalance = isIncoming
          ? prod.currentStock + entry.qty
          : prod.currentStock - entry.qty;

        txn.update(doc(db, 'products', prod.id), {
          currentStock: newBalance,
          updatedAt: now,
        });

        const methodTag =
          entry.hasManual && !entry.hasScan
            ? '[Input Manual]'
            : entry.hasManual && entry.hasScan
            ? '[Scan + Manual]'
            : '[Scan Barcode]';

        const finalNotes = notes.trim()
          ? `${methodTag} ${notes.trim()}`.slice(0, 500)
          : `${methodTag} ${defaultNoteMap[mode]}`;

        const txId = generateId(prefixMap[mode]);
        const txDoc: StockTransaction = {
          id: txId,
          productId: prod.id,
          productName: prod.name,
          type: mode,
          qty: entry.qty,
          direction,
          balanceAfter: newBalance,
          date,
          referenceNo: cleanRef.slice(0, 128),
          notes: finalNotes,
          source: sourceMap[mode],
          createdBy: userEmail.slice(0, 128),
          createdAt: now,
        };
        txn.set(doc(db, 'transactions', txId), txDoc);
        createdTransactions.push(txDoc);
      }
    });

    const totalQty = createdTransactions.reduce((acc, t) => acc + t.qty, 0);
    return { transactions: createdTransactions, totalQty };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
    throw err;
  }
}

