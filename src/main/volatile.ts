import { app } from 'electron'
import { join } from 'path'
import { existsSync, rmSync } from 'fs'
import { all, run, persist } from './db'

let _isVolatile = false
export const isVolatile = (): boolean => _isVolatile
export function setVolatileMode(value: boolean): void { _isVolatile = value }

/** Dedicated media directory for volatile sessions — completely separate from the normal media store. */
export function volatileMediaRoot(): string {
  return join(app.getPath('userData'), 'volatile-media')
}

/** Settings keys that survive a manual data wipe (API keys, appearance, backup config, etc.). */
const PRESERVED_SETTINGS = new Set([
  'theme',
  'vaultPath',
  'showTraining',
  'apiKeys',
  'catchAllDomain',
  'personalEmail',
  'personalEmailPassword',
  'backupDir',
  'autoBackup',
  'worldClocks',
  'hardenFingerprint',
  'globalVpnConfigId',
  'reportOptions',
  'showBookmarks',
  'ghostMode',
  'seenWelcomeVersion',
  'tutorialCompleted',
  'osintSkillLevel',
  'dashboardLayout'
])

/**
 * Wipe all collected investigation data from the normal (persistent) database.
 * Used by the "Wipe all data" button in Settings — NOT used by volatile mode quit.
 * Preserves: API keys, theme, VPN configs, OSINT tool library, and core app settings.
 */
export function nukeCollectedData(): void {
  const DATA_TABLES = ['projects', 'evidence', 'notes', 'boards', 'entities', 'edges', 'activity', 'personas']
  for (const table of DATA_TABLES) {
    try { run(`DELETE FROM ${table}`) } catch { /* table might not exist in older DBs */ }
  }

  const rows = all<{ key: string }>('SELECT key FROM settings')
  for (const { key } of rows) {
    if (!PRESERVED_SETTINGS.has(key)) run('DELETE FROM settings WHERE key = ?', [key])
  }

  persist(true)

  // Delete media files from the normal media store
  const mediaBase = join(app.getPath('userData'), 'media')
  for (const kind of ['evidence', 'avatars', 'persona']) {
    const dir = join(mediaBase, kind)
    if (existsSync(dir)) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }
  }

  // Delete normal persona browser sessions
  const partitions = join(app.getPath('userData'), 'Partitions')
  if (existsSync(partitions)) { try { rmSync(partitions, { recursive: true, force: true }) } catch { /* ignore */ } }
}

/**
 * Register the before-quit handler for volatile sessions.
 * The in-memory DB disappears automatically — we only need to clean up
 * the volatile media directory created during this session.
 */
export function registerVolatileQuit(): void {
  if (!_isVolatile) return
  app.on('before-quit', () => {
    const dir = volatileMediaRoot()
    if (existsSync(dir)) {
      try { rmSync(dir, { recursive: true, force: true }) } catch { /* best-effort */ }
    }
  })
}
