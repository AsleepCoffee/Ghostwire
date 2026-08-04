import { app } from 'electron'
import { join } from 'path'
import { existsSync, rmSync } from 'fs'
import { all, run, persist } from './db'

/** True when the user chose volatile mode at the startup prompt. */
let _isVolatile = false
export const isVolatile = (): boolean => _isVolatile
export function setVolatileMode(value: boolean): void { _isVolatile = value }

/** Settings keys that survive a data wipe (API keys, appearance, backup config, etc.). */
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

function deleteDir(dir: string): void {
  if (existsSync(dir)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore — best-effort cleanup
    }
  }
}

/**
 * Wipe all collected investigation data.
 * Preserves: API keys, theme, VPN configs, OSINT tool library, and core app settings.
 * Deletes: projects, evidence, notes, boards, personas, media files, persona browser sessions.
 */
export function nukeCollectedData(): void {
  const DATA_TABLES = ['projects', 'evidence', 'notes', 'boards', 'entities', 'edges', 'activity', 'personas']
  for (const table of DATA_TABLES) {
    try {
      run(`DELETE FROM ${table}`)
    } catch {
      // table might not exist in older DBs
    }
  }

  // Remove any settings keys that are session/investigation-specific
  const rows = all<{ key: string }>('SELECT key FROM settings')
  for (const { key } of rows) {
    if (!PRESERVED_SETTINGS.has(key)) {
      run('DELETE FROM settings WHERE key = ?', [key])
    }
  }

  // Flush the cleaned DB to disk immediately (cancels any pending debounced writes)
  persist(true)

  // Delete media files: evidence captures, persona avatars
  const mediaBase = join(app.getPath('userData'), 'media')
  for (const kind of ['evidence', 'avatars', 'persona']) {
    deleteDir(join(mediaBase, kind))
  }

  // Delete Electron session data for persona browsers and mailbox
  // (stored in userData/Partitions — each persona gets persist:persona_<id>)
  deleteDir(join(app.getPath('userData'), 'Partitions'))
}

/**
 * Register the before-quit handler that wipes data when the app closes
 * in volatile mode. Call once during app startup.
 */
export function registerVolatileQuit(): void {
  if (!_isVolatile) return
  app.on('before-quit', () => {
    nukeCollectedData()
  })
}
