export interface PersistenceTransaction {
  run: (sql: string, params?: unknown[]) => Promise<{ lastID?: number; changes?: number }>;
  get: (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
  all: (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;
}
