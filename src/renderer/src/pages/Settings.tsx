import { useEffect, useState } from 'react'
import {
  FolderOpen,
  FolderUp,
  Check,
  RefreshCw,
  DownloadCloud,
  ExternalLink,
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  X,
  AlertTriangle,
  Minus,
  Save,
  RotateCcw,
  Trash2
} from 'lucide-react'
import { api, type UpdateStatus, type BackupInfo } from '../lib/api'
import { Icon } from '../components/ui'
import { useSettings, THEMES } from '../lib/settings'
import { useTutorial } from '../lib/tutorial'
import { useConfirm } from '../lib/confirm'
import { fmtDateTime } from '../lib/format'
import { FREE_SERVICES, PAID_SERVICES, type ApiService } from '../lib/apiServices'
import { VpnManager } from '../components/VpnManager'
import { getLogs, clearLogs, type LogEntry } from '../lib/debugLog'

type SectionId = 'appearance' | 'features' | 'vpn' | 'email' | 'apikeys' | 'vault' | 'backups' | 'updates' | 'privacy' | 'diagnostics'

const SECTIONS: { id: SectionId; label: string; icon: string }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'Palette' },
  { id: 'features', label: 'Features', icon: 'ToggleRight' },
  { id: 'vpn', label: 'VPN', icon: 'Shield' },
  { id: 'email', label: 'Persona email', icon: 'Mail' },
  { id: 'apikeys', label: 'API keys', icon: 'KeyRound' },
  { id: 'vault', label: 'Obsidian vault', icon: 'FolderOpen' },
  { id: 'backups', label: 'Backups', icon: 'Archive' },
  { id: 'updates', label: 'Updates', icon: 'RefreshCw' },
  { id: 'privacy', label: 'Data & privacy', icon: 'ShieldCheck' },
  { id: 'diagnostics', label: 'Diagnostics', icon: 'Bug' }
]

export function Settings(): JSX.Element {
  const { settings, update } = useSettings()
  const { openTutorial } = useTutorial()
  const [section, setSection] = useState<SectionId>('appearance')
  const [vaultPath, setVaultPath] = useState<string | undefined>(undefined)
  const [msg, setMsg] = useState('')
  const [version, setVersion] = useState('')
  const [encrypted, setEncrypted] = useState<boolean | null>(null)
  const [upd, setUpd] = useState<UpdateStatus | null>(null)
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [showMailPass, setShowMailPass] = useState(false)
  const [tests, setTests] = useState<
    Record<string, { loading?: boolean; status?: 'valid' | 'invalid' | 'error' | 'untestable'; msg?: string }>
  >({})
  const [diagLogs, setDiagLogs] = useState<LogEntry[]>([])

  useEffect(() => {
    if (section === 'diagnostics') setDiagLogs(getLogs())
  }, [section])

  const testKey = async (id: string): Promise<void> => {
    const key = (settings.apiKeys ?? {})[id] ?? ''
    setTests((t) => ({ ...t, [id]: { loading: true } }))
    const res = await api.apiKeys.test(id, key)
    setTests((t) => ({ ...t, [id]: { status: res.status, msg: res.message } }))
  }

  const renderKeyRow = (s: ApiService): JSX.Element => {
    const val = (settings.apiKeys ?? {})[s.id] ?? ''
    const show = revealed[s.id]
    const test = tests[s.id] ?? {}
    return (
      <div key={s.id} className="flex items-center gap-3">
        <div className="w-40 shrink-0">
          <div className="text-sm text-slate-200 font-medium flex items-center gap-1">
            {s.name}
            {val && <span className="w-1.5 h-1.5 rounded-full bg-ok" />}
          </div>
          <button
            className="text-[11px] text-brand-glow hover:underline flex items-center gap-0.5"
            onClick={() => api.shell.openExternal(s.signup)}
            title={s.free}
          >
            {s.tier === 'paid' ? 'get a key' : 'get free key'} <ExternalLink size={9} />
          </button>
        </div>
        <div className="relative flex-1">
          <input
            className="input pr-9 font-mono text-xs"
            type={show ? 'text' : 'password'}
            placeholder={s.description}
            value={val}
            onChange={(e) => {
              setKey(s.id, e.target.value)
              setTests((t) => ({ ...t, [s.id]: {} }))
            }}
          />
          <button
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
            onClick={() => setRevealed((r) => ({ ...r, [s.id]: !r[s.id] }))}
          >
            {show ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
          {s.hint && <p className="text-[11px] text-slate-500 mt-1 leading-snug">{s.hint}</p>}
        </div>
        <div className="w-48 shrink-0 flex items-center gap-1.5">
          <button
            className="btn-ghost border border-ink-600 !px-2 !py-1.5 text-xs"
            disabled={!val || test.loading}
            onClick={() => testKey(s.id)}
            title="Test this key"
          >
            {test.loading ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />} Test
          </button>
          {test.status === 'valid' && (
            <span className="flex items-center gap-1 text-ok text-xs"><Check size={14} /> {test.msg}</span>
          )}
          {test.status === 'invalid' && (
            <span className="flex items-center gap-1 text-danger text-xs truncate" title={test.msg}><X size={14} /> {test.msg}</span>
          )}
          {test.status === 'error' && (
            <span className="flex items-center gap-1 text-warn text-xs truncate" title={test.msg}><AlertTriangle size={14} /> {test.msg}</span>
          )}
          {test.status === 'untestable' && (
            <span className="flex items-center gap-1 text-slate-500 text-xs truncate" title={test.msg}><Minus size={14} /> can’t auto-test</span>
          )}
        </div>
      </div>
    )
  }

  useEffect(() => {
    api.settings.get().then((s) => setVaultPath(s.vaultPath))
    api.app.version().then(setVersion)
    api.app.encryptionStatus().then(setEncrypted)
    return api.updates.onStatus(setUpd)
  }, [])

  const flash = (m: string): void => {
    setMsg(m)
    setTimeout(() => setMsg(''), 2500)
  }

  const pickVault = async (): Promise<void> => {
    const dir = await api.settings.pickVault()
    if (dir) {
      setVaultPath(dir)
      flash('Vault folder set.')
    }
  }

  const setKey = (id: string, value: string): void => {
    update({ apiKeys: { ...(settings.apiKeys ?? {}), [id]: value } })
  }

  const updateLabel = (): string => {
    switch (upd?.state) {
      case 'checking':
        return 'Checking for updates…'
      case 'available':
        return `Update ${upd.version} available — use the prompt to install.`
      case 'downloading':
        return `Downloading… ${upd.percent ?? 0}%`
      case 'ready':
        return `Update ${upd.version} ready to install.`
      case 'none':
        return "You're on the latest version."
      case 'dev':
        return 'Updates only run in the installed app.'
      case 'error':
        return `Update check failed: ${upd.message ?? 'unknown error'}`
      default:
        return ''
    }
  }

  return (
    <div className="h-full flex min-h-0">
      {/* Section rail */}
      <aside className="w-52 shrink-0 border-r border-ink-700 bg-ink-900/50 p-3 overflow-y-auto">
        <div className="px-2 mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-600">Settings</div>
        <div className="space-y-0.5">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                section === s.id
                  ? 'bg-brand/15 text-brand-glow font-medium'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-ink-800'
              }`}
            >
              <Icon name={s.icon} size={16} />
              {s.label}
            </button>
          ))}
        </div>
        <div className="text-[10px] text-slate-600 text-center mt-4">v{version || '…'}</div>
      </aside>

      {/* Section content */}
      <div className="flex-1 overflow-y-auto min-w-0">
        <div className="w-full max-w-6xl mx-auto px-10 py-8 space-y-6">
          {section === 'appearance' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1">Appearance</h2>
              <p className="text-sm text-slate-500 mb-4">Each theme reskins the whole app — backgrounds, chrome and accents. Applies instantly.</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {THEMES.map((t) => {
                  const active = (settings.theme ?? 'midnight') === t.id
                  return (
                    <button
                      key={t.id}
                      onClick={() => update({ theme: t.id })}
                      className={`rounded-xl border overflow-hidden text-left transition-all ${
                        active ? 'border-brand shadow-glow' : 'border-ink-700 hover:border-ink-500'
                      }`}
                    >
                      <div className="h-16 relative" style={{ background: `rgb(${t.ink[950]})` }}>
                        <div className="absolute inset-x-2 top-2 h-3 rounded" style={{ background: `rgb(${t.ink[800]})` }} />
                        <div className="absolute left-2 bottom-2 w-8 h-3 rounded" style={{ background: `rgb(${t.brand})` }} />
                        <div className="absolute left-11 bottom-2 w-5 h-3 rounded" style={{ background: `rgb(${t.accent})` }} />
                        {active && (
                          <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full flex items-center justify-center" style={{ background: `rgb(${t.brand})` }}>
                            <Check size={11} className="text-white" />
                          </span>
                        )}
                      </div>
                      <div className="px-2.5 py-1.5" style={{ background: `rgb(${t.ink[900]})` }}>
                        <div className="text-sm font-medium text-slate-100">{t.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">{t.blurb}</div>
                      </div>
                    </button>
                  )
                })}
              </div>

              <label className="flex items-center justify-between py-3 mt-5 border-t border-ink-700">
                <div className="pr-4">
                  <div className="text-sm text-slate-200 font-medium">GhostWire mode</div>
                  <div className="text-xs text-slate-500">
                    Immersive look — the branded backdrop with an animated particle network behind the app. Turn it off for a
                    clean, flat Basic UI. (Respects “reduce motion”; pauses when the window is hidden.)
                  </div>
                </div>
                <Toggle on={settings.ghostMode === true} onChange={(v) => update({ ghostMode: v })} />
              </label>

              <div className="flex items-center justify-between py-3 border-t border-ink-700">
                <div className="pr-4">
                  <div className="text-sm text-slate-200 font-medium">Guided tutorial</div>
                  <div className="text-xs text-slate-500">Walk through every section of GhostWire with a step-by-step tour.</div>
                </div>
                <button
                  className="btn-ghost border border-ink-600 text-sm shrink-0"
                  onClick={openTutorial}
                >
                  Restart tutorial
                </button>
              </div>
            </section>
          )}

          {section === 'features' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1">Features</h2>
              <p className="text-sm text-slate-500 mb-4">Turn sections on or off.</p>
              <label className="flex items-center justify-between py-2">
                <div>
                  <div className="text-sm text-slate-200 font-medium">Course Notes</div>
                  <div className="text-xs text-slate-500">Show the Course Notes shortcut in the sidebar (for the OSINT course).</div>
                </div>
                <Toggle on={settings.showTraining !== false} onChange={(v) => update({ showTraining: v })} />
              </label>
            </section>
          )}

          {section === 'vpn' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
                <Icon name="Shield" size={16} className="text-brand-glow" /> VPN exit locations
              </h2>
              <p className="text-sm text-slate-500 mb-4">
                Import your Proton WireGuard configs (one per country) to route each sock puppet through a different
                location at the same time. The <b>VPN</b> tab in the sidebar has the full setup guide and live status.
              </p>
              <VpnManager />

              <label className="flex items-center justify-between py-3 mt-4 border-t border-ink-700">
                <div>
                  <div className="text-sm text-slate-200 font-medium">Harden persona fingerprints</div>
                  <div className="text-xs text-slate-500">
                    Give each sock puppet a stable, unique browser fingerprint (user-agent, canvas, WebGL, hardware) so
                    personas — and your real browser — don't look identical. Applies to in-app browsing.
                  </div>
                </div>
                <Toggle on={settings.hardenFingerprint !== false} onChange={(v) => update({ hardenFingerprint: v })} />
              </label>
            </section>
          )}

          {section === 'email' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
                <Icon name="Mail" size={16} className="text-brand-glow" /> Persona email
              </h2>
              <p className="text-sm text-slate-500 mb-3">
                Personas can use a free disposable mailbox (mail.tm) out of the box. If you own a domain with{' '}
                <b>catch-all email</b> (e.g. Cloudflare Email Routing — free), set it here to give personas durable
                addresses like <code className="text-accent">handle@yourdomain.com</code> that won’t be blocked as disposable.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-4xl">
                <div>
                  <label className="label">Catch-all domain (optional)</label>
                  <input
                    className="input"
                    placeholder="yourdomain.com"
                    value={settings.catchAllDomain ?? ''}
                    onChange={(e) => update({ catchAllDomain: e.target.value.trim().replace(/^@/, '') })}
                  />
                </div>
                <div>
                  <label className="label">Dedicated receiving account</label>
                  <input
                    className="input"
                    placeholder="yourcrew.osint@gmail.com"
                    value={settings.personalEmail ?? ''}
                    onChange={(e) => update({ personalEmail: e.target.value.trim() })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="label">Receiving account password (optional — auto sign-in)</label>
                  <div className="relative max-w-md">
                    <input
                      className="input pr-10"
                      type={showMailPass ? 'text' : 'password'}
                      placeholder="Re-fills the webmail login if you get signed out"
                      value={settings.personalEmailPassword ?? ''}
                      onChange={(e) => update({ personalEmailPassword: e.target.value })}
                    />
                    <button
                      type="button"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                      onClick={() => setShowMailPass((v) => !v)}
                      title={showMailPass ? 'Hide' : 'Show'}
                    >
                      {showMailPass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-600 mt-2">
                Use a <b>dedicated</b> account (e.g. a throwaway Gmail), not your personal inbox — catch-all aliases all forward
                there, and you read them from the <b>Mailbox</b> tab (which also has a step-by-step setup guide). The optional
                password is stored locally in plaintext and only auto-fills that account’s webmail login.
              </p>
            </section>
          )}

          {section === 'apikeys' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
                <KeyRound size={16} className="text-brand-glow" /> API keys
              </h2>
              <p className="text-sm text-slate-500 mb-4">
                Optional and stored locally only. Adding a key unlocks its integration tool and richer graph transforms.
                Use <b>Test</b> to confirm a key works.
              </p>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mb-2">Free tier</div>
              <div className="space-y-2.5">{FREE_SERVICES.map(renderKeyRow)}</div>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mt-5 mb-2 flex items-center gap-2">
                Paid <span className="px-1.5 py-0.5 rounded bg-warn/15 text-warn text-[9px] normal-case tracking-normal">requires a subscription</span>
              </div>
              <div className="space-y-2.5">{PAID_SERVICES.map(renderKeyRow)}</div>
            </section>
          )}

          {section === 'vault' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1">Obsidian vault</h2>
              <p className="text-sm text-slate-500 mb-4">
                Notes export as Markdown into a <code className="text-accent">GhostWire</code> subfolder of this vault.
              </p>
              <div className="flex items-center gap-3">
                <div className="flex-1 input flex items-center gap-2 font-mono text-xs">
                  <FolderOpen size={15} className="text-slate-500" />
                  <span className="truncate">{vaultPath || 'No vault selected'}</span>
                </div>
                <button className="btn-primary" onClick={pickVault}>
                  <FolderOpen size={16} /> Choose folder
                </button>
              </div>
              <button
                className="btn-ghost border border-ink-600 mt-3"
                onClick={async () => {
                  const res = await api.notes.exportAll()
                  if (res) flash(`Exported ${res.exported} notes to ${res.dir}`)
                }}
                disabled={!vaultPath}
              >
                <FolderUp size={16} /> Export all notes now
              </button>
            </section>
          )}

          {section === 'backups' && <BackupSection flash={flash} />}

          {section === 'updates' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1">Updates</h2>
              <p className="text-sm text-slate-500 mb-4">
                GhostWire checks GitHub for new releases at launch and installs them automatically.
              </p>
              <div className="flex items-center gap-3">
                <button className="btn-primary" onClick={() => api.updates.check()}>
                  <RefreshCw size={16} /> Check for updates
                </button>
                {upd?.state === 'ready' && (
                  <button className="btn-ghost border border-ok/40 text-ok" onClick={() => api.updates.install()}>
                    <DownloadCloud size={16} /> Restart & install
                  </button>
                )}
                {upd && updateLabel() && <span className="text-sm text-slate-400">{updateLabel()}</span>}
              </div>
            </section>
          )}

          {section === 'diagnostics' && (
            <section className="card p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-semibold text-slate-100 mb-1">Diagnostics &amp; error log</h2>
                  <p className="text-sm text-slate-400">
                    Errors from transforms and network calls — useful for troubleshooting API keys,
                    rate limits, and connectivity issues. Stored locally; cleared on page reload.
                  </p>
                </div>
                <button
                  className="btn-ghost border border-ink-600 shrink-0 ml-4"
                  onClick={() => { clearLogs(); setDiagLogs([]) }}
                  title="Clear all log entries"
                >
                  <Trash2 size={14} /> Clear
                </button>
              </div>
              {diagLogs.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">
                  No errors recorded yet. Run some transforms to see activity here.
                </p>
              ) : (
                <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
                  {[...diagLogs].reverse().map((entry, i) => (
                    <div key={i} className="rounded-lg border border-ink-700 bg-ink-900 p-3">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded shrink-0 ${
                          entry.level === 'error' ? 'bg-danger/20 text-danger'
                          : entry.level === 'warn' ? 'bg-warn/20 text-warn'
                          : 'bg-ink-700 text-slate-400'
                        }`}>
                          {entry.level}
                        </span>
                        <span className="text-[11px] text-slate-500 shrink-0">{new Date(entry.at).toLocaleString()}</span>
                        <span className="text-[11px] text-accent truncate">{entry.source}</span>
                      </div>
                      <p className="text-xs text-slate-200 break-all leading-relaxed">{entry.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {section === 'privacy' && (
            <section className="card p-5">
              <h2 className="font-semibold text-slate-100 mb-1">Data & privacy</h2>
              <ul className="text-sm text-slate-400 space-y-2 mt-3">
                <li className="flex gap-2">
                  <Check size={16} className="text-ok shrink-0 mt-0.5" /> All data is stored locally in a SQLite
                  database in your app data folder. Nothing is sent to any server (except tools/APIs you invoke).
                </li>
                <li className="flex gap-2">
                  <Check size={16} className="text-ok shrink-0 mt-0.5" /> Each sock puppet has its own isolated
                  browser session so identities never cross-contaminate.
                </li>
                <li className="flex gap-2">
                  {encrypted ? (
                    <>
                      <Check size={16} className="text-ok shrink-0 mt-0.5" /> The database is <b>encrypted at rest</b>.
                    </>
                  ) : (
                    <>
                      <Icon name="TriangleAlert" size={16} className="text-warn shrink-0 mt-0.5" /> Persona credentials,
                      API keys and mailbox passwords are stored unencrypted in the local database — enable OS full-disk
                      encryption (e.g. BitLocker) and keep your device secured.
                    </>
                  )}
                </li>
              </ul>

              <div className="mt-6 pt-5 border-t border-ink-700">
                <h3 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
                  <Icon name="Flame" size={16} className="text-danger" /> Nuke collected data
                </h3>
                <p className="text-sm text-slate-400 mb-3">
                  Permanently delete all investigations, evidence, notes, link charts, personas, and
                  captured media. Your API keys, appearance settings, VPN configs, and OSINT tool
                  library are kept. GhostWire will restart.
                </p>
                <NukeButton />
              </div>

              <div className="mt-5 pt-5 border-t border-ink-700">
                <h3 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
                  <Icon name="Ghost" size={16} className="text-brand-glow" /> Volatile mode (Trace Labs)
                </h3>
                <p className="text-sm text-slate-400">
                  Launch GhostWire with the <code className="text-accent">--volatile</code> flag to
                  automatically wipe all collected data when the app closes — no manual cleanup needed.
                  Perfect for Trace Labs competitions or any session where you want zero footprint.
                </p>
                <p className="text-[11px] text-slate-500 mt-2">
                  Example shortcut target: <code className="text-slate-400">GhostWire.exe --volatile</code>
                </p>
              </div>
            </section>
          )}

          {msg && <div className="text-sm text-ok">{msg}</div>}
        </div>
      </div>
    </div>
  )
}

function BackupSection({ flash }: { flash: (m: string) => void }): JSX.Element {
  const { settings, update } = useSettings()
  const confirm = useConfirm()
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [busy, setBusy] = useState(false)

  const refresh = (): void => {
    api.backup.list().then(setBackups)
  }
  useEffect(() => {
    refresh()
  }, [settings.backupDir])

  const pickFolder = async (): Promise<void> => {
    const dir = await api.backup.pickFolder()
    if (dir) {
      await update({ backupDir: dir })
      refresh()
    }
  }

  const backupNow = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await api.backup.run()
      flash(r.ok ? 'Backup created ✓' : `Backup failed: ${r.error ?? 'unknown error'}`)
      refresh()
    } finally {
      setBusy(false)
    }
  }

  const restore = async (path: string, name: string): Promise<void> => {
    const ok = await confirm({
      title: 'Restore this backup?',
      message: `This replaces all current data with the contents of “${name}”. GhostWire will restart. Anything since that backup will be lost.`,
      confirmText: 'Restore & restart',
      danger: true
    })
    if (!ok) return
    await api.backup.restore(path) // app relaunches on success
  }

  const restoreFromFolder = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Restore from a folder?',
      message: 'This replaces ALL current data with the chosen backup and restarts GhostWire. Anything since that backup will be lost.',
      confirmText: 'Choose & restore',
      danger: true
    })
    if (!ok) return
    await api.backup.restore()
  }

  return (
    <section className="card p-5">
      <h2 className="font-semibold text-slate-100 mb-1 flex items-center gap-2">
        <Icon name="Archive" size={16} className="text-brand-glow" /> Backups
      </h2>
      <p className="text-sm text-slate-500 mb-4">
        Back up everything — investigations, personas, notes, link charts, evidence images and settings — to a folder you
        choose. Each backup is a timestamped copy; the latest {15} are kept.
      </p>

      <div className="flex items-center gap-3">
        <div className="flex-1 input flex items-center gap-2 font-mono text-xs">
          <FolderOpen size={15} className="text-slate-500" />
          <span className="truncate">{settings.backupDir || 'No backup folder selected'}</span>
        </div>
        <button className="btn-primary" onClick={pickFolder}>
          <FolderOpen size={16} /> Choose folder
        </button>
      </div>

      <label className="flex items-center justify-between py-3 mt-2 border-t border-ink-700">
        <div>
          <div className="text-sm text-slate-200 font-medium">Automatic backups</div>
          <div className="text-xs text-slate-500">Make a backup on launch (at most once a day) when a folder is set.</div>
        </div>
        <Toggle on={settings.autoBackup === true} onChange={(v) => update({ autoBackup: v })} />
      </label>

      <div className="flex items-center gap-2">
        <button className="btn-primary" onClick={backupNow} disabled={!settings.backupDir || busy}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Back up now
        </button>
        <button className="btn-ghost border border-ink-600" onClick={() => api.backup.reveal()} disabled={!settings.backupDir}>
          <ExternalLink size={15} /> Open folder
        </button>
        <button className="btn-ghost border border-ink-600 ml-auto" onClick={restoreFromFolder}>
          <RotateCcw size={15} /> Restore from folder…
        </button>
      </div>

      {settings.lastBackupAt && (
        <p className="text-[11px] text-slate-500 mt-2">Last backup: {fmtDateTime(settings.lastBackupAt)}</p>
      )}

      {backups.length > 0 && (
        <div className="mt-4">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mb-2">
            Recent backups in this folder
          </div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {backups.map((b) => (
              <div key={b.path} className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-900/50 px-3 py-2">
                <Icon name="Archive" size={14} className="text-slate-500 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-slate-200 truncate">{fmtDateTime(b.at)}</div>
                  <div className="text-[11px] text-slate-500 truncate">{b.sizeMB} MB · {b.name}</div>
                </div>
                <button className="btn-ghost border border-ink-600 !px-2 !py-1 text-xs" onClick={() => api.backup.reveal(b.path)} title="Open in file manager">
                  <ExternalLink size={13} />
                </button>
                <button className="btn-ghost border border-ink-600 !px-2 !py-1 text-xs" onClick={() => restore(b.path, b.name)} title="Restore this backup">
                  <RotateCcw size={13} /> Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Portable export / import — move everything to another device or OS */}
      <div className="mt-5 pt-4 border-t border-ink-700">
        <div className="text-sm text-slate-200 font-medium">Move to another device</div>
        <p className="text-xs text-slate-500 mt-1 mb-2">
          Export everything — investigations, personas, notes, link charts, evidence, VPN configs and settings — to one
          portable <code className="text-accent">.gwpack</code> file, then import it into GhostWire on any platform
          (Windows or Linux). Importing replaces the current data and restarts the app.
        </p>
        <div className="flex gap-2">
          <button
            className="btn-primary"
            onClick={async () => {
              const r = await api.backup.exportPack()
              if (typeof r === 'string') flash(`Exported → ${r}`)
              else if (r && 'error' in r) flash(`Export failed: ${r.error}`)
            }}
          >
            <Save size={16} /> Export to file…
          </button>
          <button
            className="btn-ghost border border-ink-600"
            onClick={async () => {
              const ok = await confirm({
                title: 'Import a GhostWire pack?',
                message: 'This replaces ALL current data with the pack contents and restarts the app. Export first if unsure.',
                confirmText: 'Choose file & import',
                danger: true
              })
              if (!ok) return
              const r = await api.backup.importPack()
              if (!r.ok && r.error && r.error !== 'Cancelled') flash(`Import failed: ${r.error}`)
            }}
          >
            <RotateCcw size={15} /> Import from file…
          </button>
        </div>
      </div>
    </section>
  )
}

function NukeButton(): JSX.Element {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)

  const handleNuke = async (): Promise<void> => {
    const step1 = await confirm({
      title: 'Nuke all collected data?',
      message:
        'This permanently deletes every investigation, piece of evidence, note, link chart, persona, and captured media file. Your API keys, appearance settings, VPN configs, and OSINT tool library are kept.\n\nGhostWire will restart when done. This cannot be undone.',
      confirmText: 'Yes, delete everything',
      danger: true
    })
    if (!step1) return

    const step2 = await confirm({
      title: 'Are you absolutely sure?',
      message: 'This is your last chance. All collected data will be permanently destroyed.',
      confirmText: 'Nuke it',
      danger: true
    })
    if (!step2) return

    setBusy(true)
    await api.app.nukeData()
  }

  return (
    <button
      className="btn-ghost border border-danger/50 text-danger hover:bg-danger hover:text-white hover:border-danger transition-colors"
      onClick={handleNuke}
      disabled={busy}
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : <Icon name="Flame" size={16} />}
      Nuke collected data
    </button>
  )
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }): JSX.Element {
  return (
    <button
      onClick={() => onChange(!on)}
      className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${on ? 'bg-brand' : 'bg-ink-600'}`}
    >
      <span
        className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? 'left-[22px]' : 'left-0.5'}`}
      />
    </button>
  )
}
