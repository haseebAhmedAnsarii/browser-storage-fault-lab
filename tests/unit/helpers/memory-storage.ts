/**
 * Deterministic in-memory implementation of the Web Storage `Storage` interface
 * for unit testing without relying on global browser state.
 */
export class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    const normalized = String(key);
    return this.store.get(normalized) ?? null;
  }

  key(index: number): string | null {
    if (!Number.isFinite(index) || index < 0) {
      return null;
    }
    const keys = Array.from(this.store.keys());
    return keys[Math.trunc(index)] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.store.set(String(key), String(value));
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.store.entries());
  }
}
