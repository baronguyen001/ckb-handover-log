// Small asynchronous IndexedDB test double. Real browser persistence is also checked in the UI smoke run.
export function memoryIndexedDB(): IDBFactory {
  const databases = new Map<string, Map<string, unknown>>();
  return {
    open(name: string) {
      const fresh = !databases.has(name);
      if (fresh) databases.set(name, new Map());
      const rows = databases.get(name)!;
      const db = {
        createObjectStore() {},
        close() {},
        transaction(_name: string, mode?: string) {
          const tx: Record<string, unknown> = {};
          const staged = new Map(rows);
          tx.objectStore = () => ({
            getAll() {
              const request: Record<string, unknown> = {};
              setTimeout(() => {
                request.result = structuredClone([...rows.values()]);
                (request.onsuccess as () => void)?.();
              }, 0);
              return request;
            },
            put(value: { id: string }) {
              staged.set(value.id, structuredClone(value));
            },
          });
          if (mode === 'readwrite')
            setTimeout(() => {
              rows.clear();
              staged.forEach((value, key) => rows.set(key, value));
              (tx.oncomplete as () => void)?.();
            }, 0);
          return tx;
        },
      };
      const request: Record<string, unknown> = { result: db };
      setTimeout(() => {
        if (fresh) (request.onupgradeneeded as () => void)?.();
        (request.onsuccess as () => void)?.();
      }, 0);
      return request;
    },
  } as unknown as IDBFactory;
}
