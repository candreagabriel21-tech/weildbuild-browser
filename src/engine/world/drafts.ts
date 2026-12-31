// WeildBuild engine, local drafts.
// Studio drafts live in the browser's IndexedDB (plain JSON, versioned), so an unsaved world survives a
// reload and "My Drafts" works without an account. Browser only; every call reports failures by rejecting.

export interface DraftRecord {
  id: string;
  name: string;
  description: string;
  savedAt: number;
  /** Size in characters, for the list. */
  size: number;
}

export interface DraftContent extends DraftRecord {
  text: string;
}

const DB_NAME = "weildbuild-studio";
const STORE = "drafts";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser cannot store drafts (IndexedDB is unavailable)."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open the drafts database."));
    req.onblocked = () => reject(new Error("The drafts database is blocked by another tab."));
  });
}

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = run(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          if (request) resolve(request.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("The drafts database reported an error."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("The drafts database was aborted."));
        };
      })
  );
}

/** Everything but the text itself (what the drafts list shows). */
function summaryOf({ text, ...summary }: DraftContent): DraftRecord {
  void text;
  return summary;
}

export function saveDraft(id: string, name: string, description: string, text: string): Promise<DraftRecord> {
  const record: DraftContent = { id, name: name.trim() || "Untitled draft", description, savedAt: Date.now(), size: text.length, text };
  return withStore("readwrite", (store) => store.put(record)).then(() => summaryOf(record));
}

export function listDrafts(): Promise<DraftRecord[]> {
  return withStore<DraftContent[]>("readonly", (store) => store.getAll()).then((all) => all.map(summaryOf).sort((a, b) => b.savedAt - a.savedAt));
}

export function loadDraft(id: string): Promise<DraftContent | null> {
  return withStore<DraftContent | undefined>("readonly", (store) => store.get(id)).then((r) => r ?? null);
}

export function deleteDraft(id: string): Promise<void> {
  return withStore<undefined>("readwrite", (store) => store.delete(id)).then(() => undefined);
}

/** The draft the studio keeps updating while you work. */
export const AUTOSAVE_DRAFT_ID = "autosave";
