export interface TrackedTx {
  txHash: string;
  type: "listing" | "escrow" | "checkin" | "settlement" | "other";
  title: string;
  amountNIM?: number;
  payload?: any;
  createdAt: number;
  status: "broadcasting" | "confirming" | "confirmed" | "failed";
  error?: string;
}

const STORAGE_KEY = "acta_pending_txs_v1";
let memoryTxs: TrackedTx[] = [];
let listeners: Array<(txs: TrackedTx[]) => void> = [];

function loadStorage(): TrackedTx[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Purge any stale items older than 2 hours
      const now = Date.now();
      return parsed.filter((t: TrackedTx) => now - (t.createdAt || 0) < 2 * 3600 * 1000);
    }
  } catch {}
  return [];
}

function saveStorage(txs: TrackedTx[]) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(txs));
  } catch {}
}

function notifyListeners() {
  const current = getTrackedTxs();
  listeners.forEach((fn) => {
    try {
      fn(current);
    } catch {}
  });
}

export function getTrackedTxs(): TrackedTx[] {
  if (typeof window === "undefined") return memoryTxs;
  const stored = loadStorage();
  // Merge memory and stored by txHash
  const map = new Map<string, TrackedTx>();
  stored.forEach((t) => map.set(t.txHash.toLowerCase(), t));
  memoryTxs.forEach((t) => map.set(t.txHash.toLowerCase(), t));
  return Array.from(map.values());
}

export function trackTx(
  item: Omit<TrackedTx, "createdAt" | "status"> & {
    createdAt?: number;
    status?: TrackedTx["status"];
  }
): TrackedTx {
  const cleanHash = item.txHash.replace(/^0x/, "").toLowerCase();
  const tx: TrackedTx = {
    ...item,
    txHash: cleanHash,
    createdAt: item.createdAt || Date.now(),
    status: item.status || "confirming",
  };

  const current = getTrackedTxs().filter((t) => t.txHash.toLowerCase() !== cleanHash);
  current.unshift(tx);

  memoryTxs = current;
  saveStorage(current);
  notifyListeners();
  return tx;
}

export function updateTxStatus(
  txHash: string,
  status: TrackedTx["status"],
  extra?: { error?: string }
) {
  const cleanHash = txHash.replace(/^0x/, "").toLowerCase();
  const current = getTrackedTxs();
  let found = false;

  const updated = current.map((t) => {
    if (t.txHash.toLowerCase() === cleanHash) {
      found = true;
      return {
        ...t,
        status,
        ...(extra?.error ? { error: extra.error } : {}),
      };
    }
    return t;
  });

  if (found) {
    memoryTxs = updated;
    saveStorage(updated);
    notifyListeners();
  }
}

export function removeTrackedTx(txHash: string) {
  const cleanHash = txHash.replace(/^0x/, "").toLowerCase();
  const current = getTrackedTxs().filter((t) => t.txHash.toLowerCase() !== cleanHash);
  memoryTxs = current;
  saveStorage(current);
  notifyListeners();
}

export function subscribeTxTracker(callback: (txs: TrackedTx[]) => void): () => void {
  listeners.push(callback);
  callback(getTrackedTxs());
  return () => {
    listeners = listeners.filter((fn) => fn !== callback);
  };
}
