export { createClient, type ClientOptions, type Sql } from "./client.js";
export { migrate, pendingMigrations } from "./migrate.js";
export { MIGRATIONS, type Migration } from "./migrations.js";
export { StoreNotMigratedError, readTextValues } from "./texts.js";
export * from "./auth/index.js";
export {
  ABSOLUTE_MAX_LENGTH,
  checkTextValue,
  saveText,
  undoText,
  type EditError,
  type EditResult,
} from "./edits.js";
export { syncTexts, type StoreSyncKey, type StoreSyncResult } from "./sync.js";
export {
  listTexts,
  restoreVersion,
  textHistory,
  type TextEntry,
  type VersionEntry,
} from "./menu-texts.js";
export { importTexts, type ImportResult } from "./import.js";
