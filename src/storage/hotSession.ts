// 热重载热存档：桌面外壳刷新渲染层（F5 / 新版本构建）之前，把当前遭遇原样存一份，
// 启动后自动恢复。与「存档库」不同——这是瞬时续档，恢复后立即删除，不占用户可见的档位。
// 只存一份（KEY 固定），体积上限靠 IndexedDB 自己撑，不需要版本迁移。
const DB_NAME = "4enext-hot-session";
const STORE = "session";
const KEY = "current";

export interface HotSession {
  pause?: import("../battle/powerPause").PowerPause;
  revision?: string;
  savedAt: number;
  /** 遭遇快照（与存档库同结构；立绘字节不复制，恢复后由图片缓存按需取回） */
  snapshot: unknown;
  /** 当前遭遇条目（新建遭遇未入库时为 null） */
  currentEnc: { id: string; name: string } | null;
  stage: "manage" | "run";
  /** 战斗日志（原样恢复，避免刷新后看不到刚才的判定过程） */
  log: unknown[];
  undo?: import("../types").UndoUnit[];
  diagnostics?: ReturnType<typeof import("../diagLog").diagnosticSnapshot>;
  links?: [string,number | undefined][];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB 不可用"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("打开热存档库失败"));
  });
  return dbPromise;
}

/** 写入热存档；失败返回 false（例如 IndexedDB 不可用），调用方仍可继续刷新。 */
export async function saveHotSession(session: HotSession): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store=tx.objectStore(STORE);
      const read=store.get(KEY);
      read.onsuccess=()=>{
        // Another tab must not replace a suspended declaration before it is resumed.
        if(read.result?.pause){tx.abort();return;}
        try{store.put({...session,revision:crypto.randomUUID()},KEY)}
        catch{tx.abort()}
      };
      tx.onabort = () => reject(tx.error ?? new Error("事务中止"));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("写入热存档失败"));
    });
    return true;
  } catch {
    return false;
  }
}

/** 读取热存档；没有或损坏返回 null。 */
export async function loadHotSession(): Promise<HotSession | null> {
  try {
    const db = await openDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("读取热存档失败"));
    });
    const s = raw as HotSession | null;
    if (!s || typeof s !== "object" || !s.snapshot || typeof s.snapshot !== "object") return null;
    return s;
  } catch {
    return null;
  }
}

/** 删除热存档：恢复成功后调用，避免下次正常启动又被旧状态覆盖。 */
export async function clearHotSession(expected?: HotSession): Promise<boolean> {
  let removed=false;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      if (!expected) {store.delete(KEY);removed=true;}
      else {
        const request = store.get(KEY);
        request.onsuccess = () => {
          const current = request.result as HotSession | undefined;
          if (current && current.revision === expected.revision && current.savedAt === expected.savedAt) {store.delete(KEY);removed=true;}
        };
      }
      tx.onabort = () => reject(tx.error ?? new Error("事务中止"));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("删除热存档失败"));
    });
    return removed;
  } catch {
    return false;
  }
}
