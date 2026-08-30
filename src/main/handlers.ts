import { ipcMain, dialog, BrowserWindow, clipboard, nativeImage, app, net, webContents } from 'electron'
import { setIntentionalMaximize } from './win-state'
import { randomUUID, createHash } from 'crypto'
import { existsSync, mkdirSync, writeFileSync, copyFileSync, unlinkSync, readFileSync } from 'fs'
import { join, dirname, basename } from 'path'
import { all, get, run, encryptionAvailable } from './db'
import { isVolatile, nukeCollectedData } from './volatile'
import { exportAllNotes, writeNote } from './export'
import exifr from 'exifr'
import AdmZip from 'adm-zip'
import { pickImage, saveDataUrl, saveMediaBytes, resolveMediaPath, mediaFileUrl, importImageFromUrl, readMedia, fetchAvatar, copyMediaToPath } from './media'
import { testAllTools } from './toolcheck'
import { testApiKey } from './apitest'
import { createMailbox, listMessages, getMessage } from './mail'
import { buildHtmlReport, buildPrintReport, buildDocxHtml, buildPersonaHtmlReport, type ReportData } from './report'
import HTMLtoDOCX from 'html-to-docx'
import { openInAppTabs } from './browserbridge'
import sherlockData from './sherlock.json'
import { ocrImage } from './ocr'
import { applyPersonaProxies } from './vpn'
import type {
  AppSettings,
  Board,
  EntityEdge,
  EntityNode,
  Evidence,
  EvidenceVerify,
  GeoResult,
  Note,
  Persona,
  Project,
  RedditItem,
  ReconHost,
  ReportOptions,
  ToolLink
} from '../shared/types'

const now = (): number => Date.now()

/** Append an entry to an investigation's activity log. */
function logActivity(projectId: string | null | undefined, type: string, message: string): void {
  if (!projectId) return
  run('INSERT INTO activity (id,projectId,type,message,at) VALUES (?,?,?,?,?)', [
    randomUUID(),
    projectId,
    type,
    message,
    now()
  ])
}
const j = (v: unknown): string => JSON.stringify(v ?? null)
const pj = <T>(s: unknown, fallback: T): T => {
  try {
    return s ? (JSON.parse(String(s)) as T) : fallback
  } catch {
    return fallback
  }
}

// ---------- mappers ----------
function mapPersona(r: Record<string, unknown>): Persona {
  return {
    id: String(r.id),
    name: String(r.name ?? ''),
    handle: String(r.handle ?? ''),
    status: (r.status as Persona['status']) ?? 'draft',
    projectId: (r.projectId as string) ?? null,
    avatarPath: (r.avatarPath as string) ?? null,
    bio: (r.bio as string) ?? '',
    gender: (r.gender as string) ?? '',
    birthdate: (r.birthdate as string) ?? '',
    location: (r.location as string) ?? '',
    nationality: (r.nationality as string) ?? '',
    email: (r.email as string) ?? '',
    phone: (r.phone as string) ?? '',
    occupation: (r.occupation as string) ?? '',
    backstory: (r.backstory as string) ?? '',
    accounts: pj(r.accounts, []),
    tags: pj(r.tags, []),
    mailbox: r.mailbox ? pj(r.mailbox, null) : null,
    partition: String(r.partition),
    vpnConfigId: (r.vpnConfigId as string) ?? null,
    createdAt: Number(r.createdAt),
    updatedAt: Number(r.updatedAt)
  }
}

function mapNote(r: Record<string, unknown>): Note {
  return {
    id: String(r.id),
    title: String(r.title ?? ''),
    body: String(r.body ?? ''),
    folder: String(r.folder ?? 'Inbox'),
    projectId: (r.projectId as string) ?? null,
    tags: pj(r.tags, []),
    pinned: Number(r.pinned) === 1,
    createdAt: Number(r.createdAt),
    updatedAt: Number(r.updatedAt)
  }
}

function mapBoard(r: Record<string, unknown>): Board {
  return {
    id: String(r.id),
    name: String(r.name ?? ''),
    description: (r.description as string) ?? '',
    projectId: (r.projectId as string) ?? null,
    createdAt: Number(r.createdAt),
    updatedAt: Number(r.updatedAt)
  }
}

function mapProject(r: Record<string, unknown>): Project {
  return {
    id: String(r.id),
    name: String(r.name ?? ''),
    type: (r.type as Project['type']) ?? 'person',
    subject: String(r.subject ?? ''),
    status: (r.status as Project['status']) ?? 'active',
    dataPoints: pj(r.dataPoints, []),
    known: String(r.known ?? ''),
    objectives: String(r.objectives ?? ''),
    timezone: (r.timezone as string) ?? '',
    archived: Number(r.archived) === 1,
    createdAt: Number(r.createdAt),
    updatedAt: Number(r.updatedAt)
  }
}

function mapNode(r: Record<string, unknown>): EntityNode {
  return {
    id: String(r.id),
    boardId: String(r.boardId),
    type: r.type as EntityNode['type'],
    label: String(r.label ?? ''),
    props: pj(r.props, {}),
    notes: (r.notes as string) ?? '',
    x: Number(r.x),
    y: Number(r.y),
    createdAt: Number(r.createdAt)
  }
}

function mapEdge(r: Record<string, unknown>): EntityEdge {
  return {
    id: String(r.id),
    boardId: String(r.boardId),
    source: String(r.source),
    target: String(r.target),
    label: (r.label as string) ?? '',
    createdAt: Number(r.createdAt)
  }
}

function mapTool(r: Record<string, unknown>): ToolLink {
  return {
    id: String(r.id),
    name: String(r.name ?? ''),
    url: String(r.url ?? ''),
    category: String(r.category ?? 'General'),
    description: (r.description as string) ?? '',
    builtin: Number(r.builtin) === 1,
    sortOrder: Number(r.sortOrder ?? 0),
    openMode: (r.openMode as 'embed' | 'external') ?? 'embed',
    health: (r.health as ToolLink['health']) ?? null,
    checkedAt: r.checkedAt != null ? Number(r.checkedAt) : null
  }
}

function mapEvidence(r: Record<string, unknown>): Evidence {
  return {
    id: String(r.id),
    projectId: (r.projectId as string) ?? null,
    kind: (r.kind as Evidence['kind']) ?? 'screenshot',
    path: String(r.path),
    sourceUrl: (r.sourceUrl as string) ?? '',
    title: (r.title as string) ?? '',
    sha256: String(r.sha256 ?? ''),
    capturedAt: Number(r.capturedAt),
    note: (r.note as string) ?? '',
    ocr: (r.ocr as string) ?? '',
    geoLat: r.geoLat != null ? Number(r.geoLat) : null,
    geoLng: r.geoLng != null ? Number(r.geoLng) : null,
    geoLabel: (r.geoLabel as string) ?? '',
    artifacts: (() => {
      try {
        return r.artifacts ? JSON.parse(String(r.artifacts)) : []
      } catch {
        return []
      }
    })()
  }
}

/** Best-effort HTTP metadata for a forensic capture: the redirect chain and the
 *  final response headers, from an independent request at capture time (uses the
 *  app session so cookies/proxy apply). Supplements the rendered capture. */
function captureHttpMeta(url: string): Promise<{
  redirectChain: { url: string; status: number }[]
  finalStatus: number
  server?: string
  contentType?: string
  headers: Record<string, string>
}> {
  return new Promise((resolve) => {
    const redirectChain: { url: string; status: number }[] = []
    let done = false
    const flat = (h: Record<string, string | string[]>): Record<string, string> => {
      const o: Record<string, string> = {}
      for (const k of Object.keys(h ?? {})) o[k.toLowerCase()] = Array.isArray(h[k]) ? (h[k] as string[]).join(', ') : String(h[k])
      return o
    }
    const finish = (finalStatus: number, headers: Record<string, string>): void => {
      if (done) return
      done = true
      resolve({ redirectChain, finalStatus, server: headers['server'], contentType: headers['content-type'], headers })
    }
    const go = (u: string, left: number): void => {
      try {
        const req = net.request({ method: 'GET', url: u, redirect: 'manual' })
        req.on('redirect', (status: number, _m: string, redirectUrl: string, headers: Record<string, string | string[]>) => {
          redirectChain.push({ url: u, status })
          try { req.abort() } catch { /* ignore */ }
          if (left > 0) go(redirectUrl, left - 1)
          else finish(status, flat(headers))
        })
        req.on('response', (res) => {
          redirectChain.push({ url: u, status: res.statusCode })
          finish(res.statusCode, flat(res.headers as Record<string, string | string[]>))
          res.on('data', () => {})
          res.on('end', () => {})
          try { req.abort() } catch { /* ignore */ }
        })
        req.on('error', () => finish(0, {}))
        req.end()
      } catch {
        finish(0, {})
      }
    }
    setTimeout(() => finish(0, {}), 12000)
    go(url, 10)
  })
}

/** Build a Markdown investigation report and copy referenced evidence next to it. */
const REPORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Day Month Year with 24h time + timezone — e.g. "24 Jun 2026, 14:32:07 (UTC-04:00)". */
function fmtReportDate(d: Date): string {
  if (isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const tz = `UTC${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`
  return `${d.getDate()} ${REPORT_MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} (${tz})`
}

function buildReport(
  project: Project,
  evidence: Evidence[],
  contents: { personas: Persona[]; notes: Note[]; boards: Board[] },
  evidenceDir: string
): string {
  const L: string[] = []
  L.push(`# Investigation report — ${project.name}`, '')
  L.push(`- **Type:** ${project.type}`)
  if (project.subject) L.push(`- **Subject:** ${project.subject}`)
  L.push(`- **Status:** ${project.status}`)
  L.push(`- **Generated:** ${fmtReportDate(new Date())}`, '')

  if (project.objectives) L.push('## Objectives', '', project.objectives, '')
  if (project.known) L.push('## Background / notes', '', project.known, '')

  if (project.dataPoints?.length) {
    L.push('## Known information', '', '| Type | Value | Note |', '| --- | --- | --- |')
    for (const d of project.dataPoints) L.push(`| ${d.type} | ${d.value} | ${d.note ?? ''} |`)
    L.push('')
  }

  if (evidence.length) {
    L.push('## Evidence', '')
    if (!existsSync(evidenceDir)) mkdirSync(evidenceDir, { recursive: true })
    for (const e of evidence) {
      const src = resolveMediaPath(e.path)
      let rel = ''
      if (src) {
        const fname = basename(src)
        copyFileSync(src, join(evidenceDir, fname))
        rel = `evidence/${fname}`
      }
      L.push(`### ${e.title || e.sourceUrl || e.id}`)
      if (e.sourceUrl) L.push(`- **URL:** ${e.sourceUrl}`)
      L.push(`- **Captured:** ${fmtReportDate(new Date(e.capturedAt))}`)
      if (e.sha256) L.push(`- **SHA-256:** \`${e.sha256}\``)
      if (rel) L.push('', `![evidence](${rel})`)
      L.push('')
    }
  }

  const names = (arr: { name?: string; title?: string }[]): string =>
    arr.map((x) => x.name ?? x.title).filter(Boolean).join(', ') || '—'
  L.push('## Linked items', '')
  L.push(`- **Personas:** ${names(contents.personas)}`)
  L.push(`- **Notes:** ${names(contents.notes)}`)
  L.push(`- **Link charts:** ${names(contents.boards)}`, '')
  L.push('---', '', '_Generated by GhostWire._')
  return L.join('\n')
}

// ---------- settings ----------
function parseSetting(v: string): unknown {
  try {
    return JSON.parse(v)
  } catch {
    return v // legacy plain-string values (e.g. an older vaultPath)
  }
}

export function getSettings(): AppSettings {
  const rows = all<{ key: string; value: string }>('SELECT key, value FROM settings')
  const out: Record<string, unknown> = {}
  for (const row of rows) out[row.key] = parseSetting(row.value)
  // Defaults
  if (out.showTraining === undefined) out.showTraining = true
  if (!out.theme || out.theme === 'cyan') out.theme = 'midnight'
  if (!out.apiKeys || typeof out.apiKeys !== 'object') out.apiKeys = {}
  return out as AppSettings
}

export function putSetting(key: string, value: unknown): void {
  run('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [
    key,
    JSON.stringify(value)
  ])
}

/** Save an image (http(s) URL or data:image URL) into the evidence locker with a
 *  SHA-256 hash. Used by the renderer and the in-browser right-click menu. */
export async function addEvidenceFromUrl(url: string, projectId: string | null): Promise<Evidence> {
  let path: string | null
  let sourceUrl = url
  if (/^data:image\//i.test(url)) {
    path = saveDataUrl('evidence', url)
    sourceUrl = ''
  } else {
    path = await importImageFromUrl('evidence', url)
  }
  if (!path) throw new Error('Could not save that image')
  const buf = readMedia(path)
  const sha = buf ? createHash('sha256').update(buf).digest('hex') : ''
  const id = randomUUID()
  run(
    'INSERT INTO evidence (id,projectId,kind,path,sourceUrl,title,sha256,capturedAt,note) VALUES (?,?,?,?,?,?,?,?,?)',
    [id, projectId ?? null, 'image', path, sourceUrl, '', sha, now(), '']
  )
  logActivity(projectId, 'evidence', `Added image${sourceUrl ? ` from ${sourceUrl}` : ''}`)
  return mapEvidence(get('SELECT * FROM evidence WHERE id = ?', [id])!)
}

export interface ExifSummary {
  gps?: { lat: number; lng: number }
  make?: string
  model?: string
  software?: string
  dateTime?: string
  fileSize?: number
  all?: Record<string, string>
}

/** Parse the full tag set (EXIF + GPS + IPTC + XMP) from an image buffer. */
export async function readExif(buf: Buffer): Promise<ExifSummary> {
  const fmt = (v: unknown): string => {
    if (v == null) return ''
    if (v instanceof Date) return v.toISOString()
    if (Array.isArray(v)) return v.join(', ')
    if (typeof v === 'object') return JSON.stringify(v)
    return String(v)
  }
  try {
    const data = (await exifr.parse(buf, {
      tiff: true,
      exif: true,
      gps: true,
      iptc: true,
      xmp: true,
      translateKeys: true,
      translateValues: true,
      reviveValues: true
    })) as Record<string, unknown> | undefined
    const all: Record<string, string> = {}
    if (data) {
      for (const [k, v] of Object.entries(data)) {
        if (k === 'latitude' || k === 'longitude') continue
        const s = fmt(v)
        if (s) all[k] = s.length > 300 ? s.slice(0, 300) + '…' : s
      }
    }
    const lat = data?.latitude as number | undefined
    const lng = data?.longitude as number | undefined
    return {
      gps: typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : undefined,
      make: data?.Make as string | undefined,
      model: data?.Model as string | undefined,
      software: data?.Software as string | undefined,
      dateTime: data?.DateTimeOriginal ? String(data.DateTimeOriginal) : undefined,
      fileSize: buf.length,
      all
    }
  } catch {
    return { fileSize: buf.length, all: {} }
  }
}

/** Gather everything for a full case report, with evidence images embedded. */
async function gatherReport(id: string, opts?: ReportOptions): Promise<ReportData | null> {
  const pr = get('SELECT * FROM projects WHERE id = ?', [id])
  if (!pr) return null
  const project = mapProject(pr)
  const evidence = await Promise.all(
    all('SELECT * FROM evidence WHERE projectId = ? ORDER BY capturedAt DESC', [id])
      .map(mapEvidence)
      .map(async (e) => {
        const buf = e.kind !== 'file' ? readMedia(e.path) : null
        const ext = (e.path.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
        const mime =
          ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
        const exif = buf ? await readExif(buf) : undefined
        return { ...e, dataUri: buf ? `data:${mime};base64,${buf.toString('base64')}` : null, exif }
      })
  )
  const notes = all('SELECT * FROM notes WHERE projectId = ? ORDER BY updatedAt DESC', [id]).map(mapNote)
  const activity = all('SELECT * FROM activity WHERE projectId = ? ORDER BY at ASC', [id]).map((a) => ({
    id: String((a as Record<string, unknown>).id),
    projectId: id,
    type: String((a as Record<string, unknown>).type ?? ''),
    message: String((a as Record<string, unknown>).message ?? ''),
    at: Number((a as Record<string, unknown>).at)
  }))
  const personas = all('SELECT * FROM personas WHERE projectId = ?', [id]).map(mapPersona)
  const boards = all('SELECT * FROM boards WHERE projectId = ?', [id]).map(mapBoard)
  const graphs = boards.map((b) => ({
    board: b,
    entities: all('SELECT * FROM entities WHERE boardId = ?', [b.id]).map(mapNode).map((e) => {
      // Inline node thumbnails as data URIs so the report's chart can show them offline.
      const img = e.props?.image
      if (typeof img === 'string' && img) {
        if (img.startsWith('data:')) return e
        if (img.startsWith('gwmedia://')) {
          const buf = readMedia(img)
          if (buf) {
            const ext = (img.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
            const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
            return { ...e, props: { ...e.props, image: `data:${mime};base64,${buf.toString('base64')}` } }
          }
        }
        return { ...e, props: { ...e.props, image: '' } } // http/unresolvable — don't reference it
      }
      return e
    }),
    edges: all('SELECT * FROM edges WHERE boardId = ?', [b.id]).map(mapEdge)
  }))
  const branded = opts?.branded !== false
  return {
    project,
    evidence,
    notes,
    activity,
    personas,
    graphs,
    logo: branded ? reportLogo() : undefined,
    branded,
    analyst: opts?.analyst,
    org: opts?.org,
    classification: opts?.classification
  }
}

/** The GhostWire app icon as a data URI, for the report header (best-effort). */
let _logoCache: string | undefined
function reportLogo(): string | undefined {
  if (_logoCache !== undefined) return _logoCache || undefined
  for (const p of [join(app.getAppPath(), 'icon.png'), join(process.resourcesPath, 'icon.png'), join(__dirname, '../../icon.png')]) {
    try {
      if (existsSync(p)) {
        _logoCache = `data:image/png;base64,${readFileSync(p).toString('base64')}`
        return _logoCache
      }
    } catch {
      /* try next */
    }
  }
  _logoCache = ''
  return undefined
}

export function registerHandlers(): void {
  // ===== Projects / Investigations =====
  ipcMain.handle('projects:list', () =>
    all('SELECT * FROM projects ORDER BY updatedAt DESC').map(mapProject)
  )
  ipcMain.handle('projects:get', (_e, id: string) => {
    const r = get('SELECT * FROM projects WHERE id = ?', [id])
    return r ? mapProject(r) : null
  })
  ipcMain.handle('projects:save', (_e, p: Partial<Project>) => {
    const t = now()
    const existing = p.id ? get('SELECT * FROM projects WHERE id = ?', [p.id]) : null
    const id = p.id ?? randomUUID()
    run(
`INSERT INTO projects (id,name,type,subject,status,dataPoints,known,objectives,timezone,archived,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, type=excluded.type, subject=excluded.subject, status=excluded.status,
         dataPoints=excluded.dataPoints, known=excluded.known, objectives=excluded.objectives,
         timezone=excluded.timezone, archived=excluded.archived, updatedAt=excluded.updatedAt`,
      [
        id,
        p.name ?? 'Untitled investigation',
        p.type ?? 'person',
        p.subject ?? '',
        p.status ?? 'active',
        j(p.dataPoints ?? []),
        p.known ?? '',
        p.objectives ?? '',
        p.timezone ?? '',
        p.archived ? 1 : 0,
        existing ? Number((existing as Record<string, unknown>).createdAt) : t,
        t
      ]
    )
    return mapProject(get('SELECT * FROM projects WHERE id = ?', [id])!)
  })
  ipcMain.handle('projects:remove', (_e, id: string) => {
    // Unlink children rather than deleting the user's data.
    run('UPDATE personas SET projectId = NULL WHERE projectId = ?', [id])
    run('UPDATE notes SET projectId = NULL WHERE projectId = ?', [id])
    run('UPDATE boards SET projectId = NULL WHERE projectId = ?', [id])
    run('DELETE FROM projects WHERE id = ?', [id])
  })
  ipcMain.handle('projects:counts', () => {
    const out: Record<string, { personas: number; notes: number; boards: number }> = {}
    const ensure = (pid: string): void => {
      if (!out[pid]) out[pid] = { personas: 0, notes: 0, boards: 0 }
    }
    for (const r of all<{ projectId: string; c: number }>(
      'SELECT projectId, COUNT(*) AS c FROM personas WHERE projectId IS NOT NULL GROUP BY projectId'
    )) {
      ensure(r.projectId)
      out[r.projectId].personas = Number(r.c)
    }
    for (const r of all<{ projectId: string; c: number }>(
      'SELECT projectId, COUNT(*) AS c FROM notes WHERE projectId IS NOT NULL GROUP BY projectId'
    )) {
      ensure(r.projectId)
      out[r.projectId].notes = Number(r.c)
    }
    for (const r of all<{ projectId: string; c: number }>(
      'SELECT projectId, COUNT(*) AS c FROM boards WHERE projectId IS NOT NULL GROUP BY projectId'
    )) {
      ensure(r.projectId)
      out[r.projectId].boards = Number(r.c)
    }
    return out
  })
  ipcMain.handle('projects:contents', (_e, id: string) => ({
    personas: all('SELECT * FROM personas WHERE projectId = ? ORDER BY updatedAt DESC', [id]).map(mapPersona),
    notes: all('SELECT * FROM notes WHERE projectId = ? ORDER BY updatedAt DESC', [id]).map(mapNote),
    boards: all('SELECT * FROM boards WHERE projectId = ? ORDER BY updatedAt DESC', [id]).map(mapBoard)
  }))
  ipcMain.handle('projects:exportReport', async (_e, id: string) => {
    const pr = get('SELECT * FROM projects WHERE id = ?', [id])
    if (!pr) return null
    const project = mapProject(pr)
    const evidence = all('SELECT * FROM evidence WHERE projectId = ? ORDER BY capturedAt DESC', [id]).map(mapEvidence)
    const contents = {
      personas: all('SELECT * FROM personas WHERE projectId = ?', [id]).map(mapPersona),
      notes: all('SELECT * FROM notes WHERE projectId = ?', [id]).map(mapNote),
      boards: all('SELECT * FROM boards WHERE projectId = ?', [id]).map(mapBoard)
    }
    const safe = project.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) || 'investigation'
    const { vaultPath } = getSettings()
    let dir: string
    if (vaultPath) {
      dir = join(vaultPath, 'GhostWire', 'reports')
    } else {
      const win = BrowserWindow.getFocusedWindow()
      const res = await dialog.showSaveDialog(win!, {
        title: 'Save investigation report',
        defaultPath: `${safe}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (res.canceled || !res.filePath) return null
      dir = dirname(res.filePath)
    }
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    const file = join(dir, `${safe}.md`)
    writeFileSync(file, buildReport(project, evidence, contents, join(dir, 'evidence')), 'utf-8')
    logActivity(id, 'report', 'Exported investigation report (Markdown)')
    return file
  })

  ipcMain.handle('projects:exportReportHtml', async (_e, id: string, opts?: ReportOptions) => {
    const data = await gatherReport(id, opts)
    if (!data) return null
    const safe = data.project.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) || 'investigation'
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Save HTML report',
      defaultPath: `${safe}.html`,
      filters: [{ name: 'HTML', extensions: ['html'] }]
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, buildHtmlReport(data), 'utf-8')
    logActivity(id, 'report', 'Exported HTML report')
    return res.filePath
  })

  ipcMain.handle('projects:exportReportPdf', async (_e, id: string, opts?: ReportOptions) => {
    const data = await gatherReport(id, opts)
    if (!data) return null
    const safe = data.project.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) || 'investigation'
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Save PDF report',
      defaultPath: `${safe}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return null
    const tmp = join(app.getPath('temp'), `gw-report-${randomUUID()}.html`)
    writeFileSync(tmp, buildPrintReport(data), 'utf-8')
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    try {
      await w.loadFile(tmp)
      const pdf = await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
      writeFileSync(res.filePath, pdf)
    } finally {
      w.destroy()
      try {
        unlinkSync(tmp)
      } catch {
        /* temp cleanup best-effort */
      }
    }
    logActivity(id, 'report', 'Exported PDF report')
    return res.filePath
  })

  ipcMain.handle('projects:exportReportDocx', async (_e, id: string, opts?: ReportOptions) => {
    const data = await gatherReport(id, opts)
    if (!data) return null
    const safe = data.project.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) || 'investigation'
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Save Word report',
      defaultPath: `${safe}.docx`,
      filters: [{ name: 'Word document', extensions: ['docx'] }]
    })
    if (res.canceled || !res.filePath) return null
    const result = await HTMLtoDOCX(buildDocxHtml(data), null, {
      title: `${data.project.name} — Investigation report`,
      margins: { top: 720, right: 720, bottom: 720, left: 720, header: 360, footer: 360, gutter: 0 }
    })
    if (!result) throw new Error('DOCX generation returned empty result')
    let finalBuf: Buffer
    if (Buffer.isBuffer(result)) {
      finalBuf = result
    } else if (result instanceof ArrayBuffer) {
      finalBuf = Buffer.from(result)
    } else {
      // Electron main process exposes Blob globally; html-to-docx may return one
      finalBuf = Buffer.from(await (result as unknown as Blob).arrayBuffer())
    }
    writeFileSync(res.filePath, finalBuf)
    logActivity(id, 'report', 'Exported Word report (.docx)')
    return res.filePath
  })

  // ===== Evidence =====
  ipcMain.handle('evidence:capture', (_e, payload: {
    dataUrl: string
    sourceUrl?: string
    title?: string
    projectId?: string | null
    kind?: Evidence['kind']
  }) => {
    const m = /^data:image\/([a-zA-Z0-9.+-]+);base64,(.*)$/.exec(payload.dataUrl)
    if (!m) throw new Error('Unsupported image data')
    const sha = createHash('sha256').update(Buffer.from(m[2], 'base64')).digest('hex')
    const path = saveDataUrl('evidence', payload.dataUrl)
    const id = randomUUID()
    run(
      'INSERT INTO evidence (id,projectId,kind,path,sourceUrl,title,sha256,capturedAt,note) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, payload.projectId ?? null, payload.kind ?? 'screenshot', path, payload.sourceUrl ?? '', payload.title ?? '', sha, now(), '']
    )
    logActivity(payload.projectId, 'evidence', `Captured evidence: ${payload.title || payload.sourceUrl || 'screenshot'}`)
    return mapEvidence(get('SELECT * FROM evidence WHERE id = ?', [id])!)
  })
  // Forensic web capture — full-page screenshot + MHTML page archive + a hashed
  // manifest, filed as one exhibit with the archive/manifest as sidecar artifacts.
  ipcMain.handle(
    'evidence:forensicCapture',
    async (_e, payload: { webContentsId: number; sourceUrl?: string; title?: string; projectId?: string | null }) => {
      const wc = webContents.fromId(payload.webContentsId)
      if (!wc) return { ok: false, error: 'No page is open to capture.' }
      const dbg = wc.debugger
      let attached = false
      try {
        try {
          dbg.attach('1.3')
          attached = true
        } catch {
          /* may already be attached */
        }
        const metrics = (await dbg.sendCommand('Page.getLayoutMetrics')) as {
          cssContentSize?: { width: number; height: number }
          contentSize?: { width: number; height: number }
        }
        const size = metrics.cssContentSize ?? metrics.contentSize ?? { width: 1280, height: 2000 }
        const width = Math.max(1, Math.ceil(size.width))
        const height = Math.min(25000, Math.max(1, Math.ceil(size.height)))
        const shot = (await dbg.sendCommand('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height, scale: 1 }
        })) as { data: string }
        // Complete page archive (HTML + inlined resources) — the forensic record.
        const snap = (await dbg.sendCommand('Page.captureSnapshot', { format: 'mhtml' })) as { data: string }

        const pngBuf = Buffer.from(shot.data, 'base64')
        const mhtmlBuf = Buffer.from(snap.data, 'utf-8')
        const url = payload.sourceUrl || wc.getURL()
        const title = payload.title || wc.getTitle() || url
        const ua = wc.getUserAgent?.() ?? app.userAgentFallback ?? ''
        const pngSha = createHash('sha256').update(pngBuf).digest('hex')
        const mhtmlSha = createHash('sha256').update(mhtmlBuf).digest('hex')

        const pngPath = saveDataUrl('evidence', `data:image/png;base64,${shot.data}`)
        const mhtmlPath = saveMediaBytes('evidence', mhtmlBuf, 'mhtml')

        // Independent HTTP request to record the redirect chain + response headers.
        const http = await captureHttpMeta(url).catch(() => null)

        const manifest = {
          tool: 'GhostWire — forensic web capture',
          url,
          finalUrl: wc.getURL(),
          title,
          capturedAt: new Date().toISOString(),
          userAgent: ua,
          page: { width, height },
          http: http
            ? { finalStatus: http.finalStatus, redirectChain: http.redirectChain, headers: http.headers }
            : undefined,
          hashAlgorithm: 'SHA-256',
          artifacts: {
            screenshot: { file: 'screenshot.png', sha256: pngSha, bytes: pngBuf.length },
            archive: { file: 'archive.mhtml', format: 'MHTML', sha256: mhtmlSha, bytes: mhtmlBuf.length }
          }
        }
        const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8')
        const manifestSha = createHash('sha256').update(manifestBuf).digest('hex')
        const manifestPath = saveMediaBytes('evidence', manifestBuf, 'json')

        const artifacts = [
          { name: 'Page archive (MHTML)', path: mhtmlPath, kind: 'multipart/related', sha256: mhtmlSha, bytes: mhtmlBuf.length },
          { name: 'Capture manifest', path: manifestPath, kind: 'application/json', sha256: manifestSha, bytes: manifestBuf.length }
        ]
        const id = randomUUID()
        run(
          'INSERT INTO evidence (id,projectId,kind,path,sourceUrl,title,sha256,capturedAt,note,artifacts) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [id, payload.projectId ?? null, 'screenshot', pngPath, url, title, pngSha, now(), '', JSON.stringify(artifacts)]
        )
        logActivity(payload.projectId, 'evidence', `Forensic capture: ${title}`)
        return {
          ok: true,
          evidence: mapEvidence(get('SELECT * FROM evidence WHERE id = ?', [id])!),
          thumb: `data:image/png;base64,${shot.data}`
        }
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) }
      } finally {
        if (attached) {
          try {
            dbg.detach()
          } catch {
            /* best effort */
          }
        }
      }
    }
  )

  // Resolve a stored artifact (e.g. MHTML archive) to a file:// URL so it can be
  // rendered in a viewer webview.
  ipcMain.handle('evidence:artifactFileUrl', (_e, mediaUrl: string) => mediaFileUrl(mediaUrl))

  // Save a stored forensic artifact (MHTML / manifest) out to a file on disk.
  ipcMain.handle('evidence:exportArtifact', async (_e, mediaUrl: string, defaultName: string) => {
    const src = resolveMediaPath(mediaUrl)
    if (!src) return null
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, { title: 'Export artifact', defaultPath: defaultName })
    if (res.canceled || !res.filePath) return null
    copyFileSync(src, res.filePath)
    return res.filePath
  })

  // Add any file (PDF, doc, video, etc.) to the locker, hashed at ingest.
  ipcMain.handle('evidence:addFile', (_e, payload: { dataUrl: string; name?: string; projectId?: string | null }) => {
    const m = /^data:([^;]+);base64,(.*)$/.exec(payload.dataUrl)
    if (!m) throw new Error('Unsupported file data')
    const mime = m[1]
    const buf = Buffer.from(m[2], 'base64')
    const sha = createHash('sha256').update(buf).digest('hex')
    const name = (payload.name || 'file').trim()
    const fromName = name.includes('.') ? name.split('.').pop() ?? '' : ''
    const ext = (fromName || mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'
    const path = saveMediaBytes('evidence', buf, ext)
    const id = randomUUID()
    run(
      'INSERT INTO evidence (id,projectId,kind,path,sourceUrl,title,sha256,capturedAt,note) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, payload.projectId ?? null, mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'file', path, '', name, sha, now(), '']
    )
    logActivity(payload.projectId, 'evidence', `Added file: ${name}`)
    return mapEvidence(get('SELECT * FROM evidence WHERE id = ?', [id])!)
  })

  ipcMain.handle('evidence:list', (_e, projectId: string | null) => {
    const rows = projectId
      ? all('SELECT * FROM evidence WHERE projectId = ? ORDER BY capturedAt DESC', [projectId])
      : all('SELECT * FROM evidence WHERE projectId IS NULL ORDER BY capturedAt DESC')
    return rows.map(mapEvidence)
  })
  ipcMain.handle('evidence:remove', (_e, id: string) => {
    run('DELETE FROM evidence WHERE id = ?', [id])
  })
  ipcMain.handle('evidence:setNote', (_e, id: string, note: string) => {
    run('UPDATE evidence SET note = ? WHERE id = ?', [String(note ?? ''), id])
  })
  ipcMain.handle('evidence:setTitle', (_e, id: string, title: string) => {
    run('UPDATE evidence SET title = ? WHERE id = ?', [String(title ?? ''), id])
  })
  ipcMain.handle('evidence:setOcr', (_e, id: string, ocr: string) => {
    run('UPDATE evidence SET ocr = ? WHERE id = ?', [String(ocr ?? ''), id])
  })
  // Run offline OCR on a stored evidence image; returns the extracted text.
  ipcMain.handle('evidence:ocr', async (_e, id: string) => {
    const r = get('SELECT path FROM evidence WHERE id = ?', [id])
    if (!r) return ''
    const buf = readMedia(String((r as Record<string, unknown>).path))
    if (!buf) return ''
    return ocrImage(buf)
  })
  // Download an image from a URL straight into the evidence locker (with SHA-256).
  ipcMain.handle('evidence:fromUrl', (_e, url: string, projectId: string | null) => addEvidenceFromUrl(url, projectId))
  // Assign / clear a map location for an exhibit (EXIF, AI guess, or set by hand).
  ipcMain.handle('evidence:setGeo', (_e, id: string, lat: number | null, lng: number | null, label?: string) => {
    run('UPDATE evidence SET geoLat = ?, geoLng = ?, geoLabel = ? WHERE id = ?', [
      lat == null ? null : Number(lat),
      lng == null ? null : Number(lng),
      String(label ?? ''),
      id
    ])
  })
  // Copy a stored image to the OS clipboard so it can be pasted into a reverse-image engine.
  ipcMain.handle('evidence:copyImage', (_e, id: string) => {
    const r = get('SELECT path FROM evidence WHERE id = ?', [id])
    if (!r) return false
    const buf = readMedia(String((r as Record<string, unknown>).path))
    if (!buf) return false
    const img = nativeImage.createFromBuffer(buf)
    if (img.isEmpty()) return false
    clipboard.writeImage(img)
    return true
  })
  // Re-hash a stored exhibit and compare it to the hash recorded at capture — proves integrity.
  ipcMain.handle('evidence:verify', (_e, id: string) => {
    const r = get('SELECT path, sha256, capturedAt, artifacts FROM evidence WHERE id = ?', [id]) as
      | { path: string; sha256: string; capturedAt: number; artifacts?: string }
      | undefined
    if (!r) return { status: 'missing', sizeBytes: 0, storedHash: '', currentHash: '' }

    // Re-hash forensic sidecar artifacts (MHTML archive, manifest) too, so the
    // whole capture set can be proven unaltered — not just the screenshot.
    let artifacts: EvidenceVerify['artifacts']
    try {
      const list = r.artifacts ? (JSON.parse(r.artifacts) as { name: string; path: string; sha256: string }[]) : []
      if (list.length) {
        artifacts = list.map((a) => {
          const b = readMedia(a.path)
          if (!b) return { name: a.name, status: 'missing' as const, storedHash: a.sha256, currentHash: '', bytes: 0 }
          const cur = createHash('sha256').update(b).digest('hex')
          return {
            name: a.name,
            status: cur === a.sha256 ? ('verified' as const) : ('altered' as const),
            storedHash: a.sha256,
            currentHash: cur,
            bytes: b.length
          }
        })
      }
    } catch {
      /* malformed artifacts — skip */
    }

    const buf = readMedia(r.path)
    if (!buf) return { status: 'missing', sizeBytes: 0, storedHash: r.sha256 ?? '', currentHash: '', artifacts }
    const current = createHash('sha256').update(buf).digest('hex')
    const stored = r.sha256 ?? ''
    if (!stored) {
      // Legacy exhibit captured before hashing — backfill it now and treat as the baseline.
      run('UPDATE evidence SET sha256 = ? WHERE id = ?', [current, id])
      return { status: 'recorded', sizeBytes: buf.length, storedHash: current, currentHash: current, artifacts }
    }
    return {
      status: current === stored ? 'verified' : 'altered',
      sizeBytes: buf.length,
      storedHash: stored,
      currentHash: current,
      artifacts
    }
  })

  // ===== Personas =====
  ipcMain.handle('personas:list', () =>
    all('SELECT * FROM personas ORDER BY updatedAt DESC').map(mapPersona)
  )
  ipcMain.handle('personas:get', (_e, id: string) => {
    const r = get('SELECT * FROM personas WHERE id = ?', [id])
    return r ? mapPersona(r) : null
  })
  ipcMain.handle('personas:save', (_e, p: Partial<Persona>) => {
    const t = now()
    const existing = p.id ? get('SELECT * FROM personas WHERE id = ?', [p.id]) : null
    const id = p.id ?? randomUUID()
    const partition = existing
      ? String((existing as Record<string, unknown>).partition)
      : `persist:persona_${id}`
    run(
      `INSERT INTO personas (id,name,handle,status,projectId,avatarPath,bio,gender,birthdate,location,nationality,email,phone,occupation,backstory,accounts,tags,mailbox,partition,vpnConfigId,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, handle=excluded.handle, status=excluded.status, projectId=excluded.projectId, avatarPath=excluded.avatarPath,
         bio=excluded.bio, gender=excluded.gender, birthdate=excluded.birthdate, location=excluded.location,
         nationality=excluded.nationality, email=excluded.email, phone=excluded.phone, occupation=excluded.occupation,
         backstory=excluded.backstory, accounts=excluded.accounts, tags=excluded.tags, mailbox=excluded.mailbox,
         vpnConfigId=excluded.vpnConfigId, updatedAt=excluded.updatedAt`,
      [
        id,
        p.name ?? 'Unnamed persona',
        p.handle ?? '',
        p.status ?? 'draft',
        p.projectId ?? null,
        p.avatarPath ?? null,
        p.bio ?? '',
        p.gender ?? '',
        p.birthdate ?? '',
        p.location ?? '',
        p.nationality ?? '',
        p.email ?? '',
        p.phone ?? '',
        p.occupation ?? '',
        p.backstory ?? '',
        j(p.accounts ?? []),
        j(p.tags ?? []),
        p.mailbox ? j(p.mailbox) : null,
        partition,
        p.vpnConfigId ?? null,
        existing ? Number((existing as Record<string, unknown>).createdAt) : t,
        t
      ]
    )
    // Pin this persona's browser session to its (possibly changed) exit country.
    applyPersonaProxies()
    return mapPersona(get('SELECT * FROM personas WHERE id = ?', [id])!)
  })
  ipcMain.handle('personas:remove', (_e, id: string) => {
    run('DELETE FROM personas WHERE id = ?', [id])
  })

  ipcMain.handle('personas:exportHtml', async () => {
    const personas = all('SELECT * FROM personas ORDER BY updatedAt DESC').map(mapPersona)
    const rows = personas.map((p) => {
      let avatarDataUri: string | null = null
      if (p.avatarPath) {
        const buf = readMedia(p.avatarPath)
        if (buf) {
          const ext = (p.avatarPath.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
          const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
          avatarDataUri = `data:${mime};base64,${buf.toString('base64')}`
        }
      }
      return { ...p, avatarDataUri }
    })
    const html = buildPersonaHtmlReport(rows, { logo: reportLogo(), branded: true })
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Export sock puppets',
      defaultPath: 'sock-puppets.html',
      filters: [{ name: 'HTML', extensions: ['html'] }]
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, html, 'utf-8')
    return res.filePath
  })

  // ===== Notes =====
  ipcMain.handle('notes:list', () =>
    all('SELECT * FROM notes ORDER BY pinned DESC, updatedAt DESC').map(mapNote)
  )
  ipcMain.handle('notes:get', (_e, id: string) => {
    const r = get('SELECT * FROM notes WHERE id = ?', [id])
    return r ? mapNote(r) : null
  })
  ipcMain.handle('notes:save', (_e, n: Partial<Note>) => {
    const t = now()
    const existing = n.id ? get('SELECT * FROM notes WHERE id = ?', [n.id]) : null
    const id = n.id ?? randomUUID()
    run(
      `INSERT INTO notes (id,title,body,folder,projectId,tags,pinned,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title, body=excluded.body, folder=excluded.folder, projectId=excluded.projectId,
         tags=excluded.tags, pinned=excluded.pinned, updatedAt=excluded.updatedAt`,
      [
        id,
        n.title ?? 'Untitled',
        n.body ?? '',
        n.folder ?? 'Inbox',
        n.projectId ?? null,
        j(n.tags ?? []),
        n.pinned ? 1 : 0,
        existing ? Number((existing as Record<string, unknown>).createdAt) : t,
        t
      ]
    )
    return mapNote(get('SELECT * FROM notes WHERE id = ?', [id])!)
  })
  ipcMain.handle('notes:remove', (_e, id: string) => {
    run('DELETE FROM notes WHERE id = ?', [id])
  })
  ipcMain.handle('notes:exportAll', async () => {
    const { vaultPath } = getSettings()
    if (!vaultPath) return null
    const notes = all('SELECT * FROM notes').map(mapNote)
    return exportAllNotes(vaultPath, notes)
  })
  ipcMain.handle('notes:exportOne', async (_e, id: string) => {
    const { vaultPath } = getSettings()
    if (!vaultPath) return null
    const r = get('SELECT * FROM notes WHERE id = ?', [id])
    if (!r) return null
    return writeNote(vaultPath, mapNote(r))
  })

  // ===== Boards / Graph =====
  ipcMain.handle('boards:list', () =>
    all('SELECT * FROM boards ORDER BY updatedAt DESC').map(mapBoard)
  )
  ipcMain.handle('boards:save', (_e, b: Partial<Board>) => {
    const t = now()
    const existing = b.id ? get('SELECT * FROM boards WHERE id = ?', [b.id]) : null
    const id = b.id ?? randomUUID()
    run(
      `INSERT INTO boards (id,name,description,projectId,createdAt,updatedAt)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, projectId=excluded.projectId, updatedAt=excluded.updatedAt`,
      [
        id,
        b.name ?? 'Untitled board',
        b.description ?? '',
        b.projectId ?? null,
        existing ? Number((existing as Record<string, unknown>).createdAt) : t,
        t
      ]
    )
    return mapBoard(get('SELECT * FROM boards WHERE id = ?', [id])!)
  })
  ipcMain.handle('boards:remove', (_e, id: string) => {
    run('DELETE FROM entities WHERE boardId = ?', [id])
    run('DELETE FROM edges WHERE boardId = ?', [id])
    run('DELETE FROM boards WHERE id = ?', [id])
  })
  ipcMain.handle('boards:graph', (_e, boardId: string) => ({
    nodes: all('SELECT * FROM entities WHERE boardId = ?', [boardId]).map(mapNode),
    edges: all('SELECT * FROM edges WHERE boardId = ?', [boardId]).map(mapEdge)
  }))
  ipcMain.handle('boards:saveNode', (_e, n: Partial<EntityNode>) => {
    const existing = n.id ? get('SELECT * FROM entities WHERE id = ?', [n.id]) : null
    const id = n.id ?? randomUUID()
    run(
      `INSERT INTO entities (id,boardId,type,label,props,notes,x,y,createdAt)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         type=excluded.type, label=excluded.label, props=excluded.props,
         notes=excluded.notes, x=excluded.x, y=excluded.y`,
      [
        id,
        n.boardId,
        n.type ?? 'custom',
        n.label ?? '',
        j(n.props ?? {}),
        n.notes ?? '',
        n.x ?? 0,
        n.y ?? 0,
        existing ? Number((existing as Record<string, unknown>).createdAt) : now()
      ]
    )
    return mapNode(get('SELECT * FROM entities WHERE id = ?', [id])!)
  })
  ipcMain.handle('boards:removeNode', (_e, id: string) => {
    run('DELETE FROM edges WHERE source = ? OR target = ?', [id, id])
    run('DELETE FROM entities WHERE id = ?', [id])
  })
  ipcMain.handle('boards:saveEdge', (_e, ed: Partial<EntityEdge>) => {
    const id = ed.id ?? randomUUID()
    run(
      `INSERT INTO edges (id,boardId,source,target,label,createdAt)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET label=excluded.label`,
      [id, ed.boardId, ed.source, ed.target, ed.label ?? '', now()]
    )
    return mapEdge(get('SELECT * FROM edges WHERE id = ?', [id])!)
  })
  ipcMain.handle('boards:removeEdge', (_e, id: string) => {
    run('DELETE FROM edges WHERE id = ?', [id])
  })

  // ===== Tools =====
  ipcMain.handle('tools:list', () =>
    all('SELECT * FROM tools ORDER BY category, sortOrder, name').map(mapTool)
  )
  ipcMain.handle('tools:save', (_e, tl: Partial<ToolLink>) => {
    const id = tl.id ?? randomUUID()
    run(
      `INSERT INTO tools (id,name,url,category,description,builtin,sortOrder,openMode)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, url=excluded.url, category=excluded.category,
         description=excluded.description, sortOrder=excluded.sortOrder, openMode=excluded.openMode`,
      [
        id,
        tl.name ?? 'Tool',
        tl.url ?? '',
        tl.category ?? 'General',
        tl.description ?? '',
        tl.builtin ? 1 : 0,
        tl.sortOrder ?? 100,
        tl.openMode ?? 'embed'
      ]
    )
    return mapTool(get('SELECT * FROM tools WHERE id = ?', [id])!)
  })
  ipcMain.handle('tools:remove', (_e, id: string) => {
    run('DELETE FROM tools WHERE id = ?', [id])
  })
  ipcMain.handle('tools:testAll', async (e) => {
    const tools = all('SELECT * FROM tools').map(mapTool)
    const results = await testAllTools(tools, (r, done, total) => {
      const t = now()
      run('UPDATE tools SET health = ?, checkedAt = ? WHERE id = ?', [r.health, t, r.id])
      if (!e.sender.isDestroyed()) e.sender.send('tools:testProgress', { ...r, done, total })
    })
    return results
  })

  // ===== Files / images =====
  ipcMain.handle('files:pickImage', (_e, kind: string) => pickImage(kind))
  ipcMain.handle('files:saveDataUrl', (_e, dataUrl: string, kind: string) => saveDataUrl(kind, dataUrl))
  ipcMain.handle('files:fetchImage', (_e, url: string, kind: string) => importImageFromUrl(kind, url))
  ipcMain.handle('files:randomAvatar', () => fetchAvatar())
  ipcMain.handle('files:saveCopy', async (_e, mediaUrl: string, defaultName: string) => {
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Save image',
      defaultPath: defaultName,
      filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    })
    if (res.canceled || !res.filePath) return null
    return copyMediaToPath(mediaUrl, res.filePath) ? res.filePath : null
  })
  ipcMain.handle('files:exportImage', async (_e, dataUrl: string, defaultName: string) => {
    const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.*)$/.exec(dataUrl)
    if (!m) throw new Error('Unsupported image data')
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'Export image',
      defaultPath: defaultName,
      filters: [{ name: 'PNG', extensions: ['png'] }]
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, Buffer.from(m[1], 'base64'))
    return res.filePath
  })
  // Return a stored media file as a data URL (used for OCR, which needs raw bytes).
  ipcMain.handle('files:readBytes', (_e, mediaUrl: string) => {
    const buf = readMedia(mediaUrl)
    return buf ? buf.toString('base64') : null
  })

  // Transcribe a gwmedia:// audio file via OpenAI Whisper.
  ipcMain.handle('audio:transcribe', async (_e, mediaUrl: string): Promise<{ text: string } | { error: string }> => {
    const key = getSettings().apiKeys?.openai
    if (!key) return { error: 'OpenAI API key not configured — add it in Settings → API Keys.' }
    const buf = readMedia(mediaUrl)
    if (!buf) return { error: 'Audio file not found.' }

    const ext = (mediaUrl.split('.').pop() ?? 'mp3').toLowerCase()
    const mimeMap: Record<string, string> = {
      mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
      ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm'
    }
    const mime = mimeMap[ext] ?? 'audio/mpeg'

    // Build multipart/form-data manually — more reliable than FormData in main process
    const boundary = `GhostWire${Date.now().toString(36)}`
    const parts: Buffer[] = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper-1\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.${ext}"\r\nContent-Type: ${mime}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]
    const body = Buffer.concat(parts)

    try {
      const res = await net.fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`
        },
        body: new Uint8Array(body) as unknown as ArrayBuffer
      })
      if (!res.ok) return { error: `Whisper API error ${res.status}: ${await res.text()}` }
      const data = await res.json() as { text: string }
      return { text: data.text ?? '' }
    } catch (e) {
      return { error: String((e as Error)?.message ?? e) }
    }
  })
  ipcMain.handle('files:dataUrl', (_e, mediaUrl: string) => {
    const buf = readMedia(mediaUrl)
    if (!buf) return null
    const ext = (mediaUrl.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
    return `data:${mime};base64,${buf.toString('base64')}`
  })
  ipcMain.handle('files:exif', async (_e, mediaUrl: string) => {
    const buf = readMedia(mediaUrl)
    if (!buf) return {}
    return readExif(buf)
  })

  // Document metadata for non-image evidence (PDF /Info + XMP, and OOXML
  // docProps for Word/Excel/PowerPoint) — author/creator/dates are classic leads.
  ipcMain.handle('files:docMeta', (_e, mediaUrl: string): { all: Record<string, string> } => {
    const buf = readMedia(mediaUrl)
    if (!buf) return { all: {} }
    const all: Record<string, string> = {}
    const head = buf.subarray(0, 5).toString('latin1')
    try {
      if (head.startsWith('%PDF')) {
        const txt = buf.toString('latin1')
        for (const key of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate']) {
          const m = txt.match(new RegExp('/' + key + '\\s*\\(((?:\\\\\\)|[^)])*)\\)'))
          if (m && m[1]) all[key] = m[1].replace(/\\([()\\])/g, '$1').trim()
        }
        const pages = (txt.match(/\/Type\s*\/Page[^s]/g) || []).length
        if (pages) all.Pages = String(pages)
      } else if (head.startsWith('PK')) {
        // OOXML (docx/xlsx/pptx) — metadata lives in docProps/*.xml.
        const zip = new AdmZip(buf)
        const pick = (xml: string, tag: string): string => xml.match(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`))?.[1] ?? ''
        const core = zip.getEntry('docProps/core.xml')?.getData().toString('utf-8') ?? ''
        const app = zip.getEntry('docProps/app.xml')?.getData().toString('utf-8') ?? ''
        const map: [string, string, string][] = [
          ['Creator', core, 'dc:creator'],
          ['Last modified by', core, 'cp:lastModifiedBy'],
          ['Title', core, 'dc:title'],
          ['Subject', core, 'dc:subject'],
          ['Created', core, 'dcterms:created'],
          ['Modified', core, 'dcterms:modified'],
          ['Revision', core, 'cp:revision'],
          ['Application', app, 'Application'],
          ['Company', app, 'Company'],
          ['Pages', app, 'Pages'],
          ['Words', app, 'Words']
        ]
        for (const [label, xml, tag] of map) {
          const v = pick(xml, tag).trim()
          if (v) all[label] = v
        }
      }
    } catch {
      /* unreadable / unsupported — return whatever we got */
    }
    return { all }
  })

  // ===== Activity log =====
  ipcMain.handle('activity:log', (_e, projectId: string, type: string, message: string) =>
    logActivity(projectId, type, message)
  )
  ipcMain.handle('activity:list', (_e, projectId: string) =>
    all('SELECT * FROM activity WHERE projectId = ? ORDER BY at DESC LIMIT 200', [projectId]).map((r) => ({
      id: String(r.id),
      projectId: String(r.projectId),
      type: String(r.type ?? ''),
      message: String(r.message ?? ''),
      at: Number(r.at)
    }))
  )

  // ===== API key testing =====
  ipcMain.handle('apikeys:test', (_e, id: string, key: string) => testApiKey(id, key))

  // ===== Shell =====
  // Links never leave the app — route to the in-app browser instead of the OS browser.
  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    openInAppTabs([url])
  })

  // ===== Clipboard (the web Clipboard API is unavailable under file://) =====
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(String(text ?? '')))
  // Copy an image (data: URL) to the OS clipboard — used to paste into reverse-image engines.
  ipcMain.handle('clipboard:writeImage', (_e, dataUrl: string) => {
    try {
      const img = nativeImage.createFromDataURL(String(dataUrl ?? ''))
      if (img.isEmpty()) return false
      clipboard.writeImage(img)
      return true
    } catch {
      return false
    }
  })

  // ===== App =====
  ipcMain.handle('app:encryptionStatus', () => encryptionAvailable())
  ipcMain.handle('app:volatileMode', () => isVolatile())
  ipcMain.handle('app:nukeData', () => {
    nukeCollectedData()
    app.relaunch()
    app.exit(0)
  })

  // ===== Window controls (frameless title bar) =====
  ipcMain.on('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.on('win:toggleMaximize', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w) return
    if (w.isMaximized()) {
      w.unmaximize()
    } else {
      setIntentionalMaximize()
      w.maximize()
    }
  })
  ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.handle('win:isMaximized', (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false)

  // ===== Network (for graph transforms / free APIs; bypasses renderer CORS) =====
  // Uses Electron's net.fetch so requests honour the default session's proxy —
  // i.e. the app-wide VPN exit when one is set.
  ipcMain.handle('net:fetchJson', async (_e, url: string, headers?: Record<string, string>) => {
    if (!/^https:\/\//i.test(url)) throw new Error('Only https URLs are allowed')
    const res = await net.fetch(url, {
      headers: { 'User-Agent': 'GhostWire-OSINT', Accept: 'application/json', ...(headers ?? {}) }
    })
    if (!res.ok) {
      let detail = ''
      try {
        const body = (await res.json()) as Record<string, unknown>
        const errs = body?.errors
        if (Array.isArray(errs) && errs.length > 0) {
          const e0 = errs[0] as Record<string, unknown>
          detail = String(e0?.details ?? e0?.message ?? '')
        } else {
          detail = String(body?.error ?? body?.message ?? body?.detail ?? '')
        }
        if (detail === 'undefined') detail = ''
      } catch { /* not JSON */ }
      throw new Error(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`)
    }
    return res.json()
  })
  ipcMain.handle('net:httpStatus', async (_e, url: string) => {
    if (!/^https?:\/\//i.test(url)) return 0
    const opts = {
      redirect: 'follow' as const,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
      }
    }
    try {
      let res = await net.fetch(url, { method: 'HEAD', ...opts })
      if (res.status === 405 || res.status === 501) res = await net.fetch(url, { method: 'GET', ...opts })
      return res.status
    } catch {
      return 0
    }
  })

  // ===== Email / phone intelligence =====
  // Gravatar profile by email (md5 of the lowercased address). No key needed.
  ipcMain.handle('intel:gravatar', async (_e, email: string) => {
    const hash = createHash('md5').update(email.trim().toLowerCase()).digest('hex')
    try {
      const res = await net.fetch(`https://gravatar.com/${hash}.json`, { headers: { 'User-Agent': 'GhostWire-OSINT' } })
      if (!res.ok) return { found: false, hash }
      const j = (await res.json()) as { entry?: Record<string, unknown>[] }
      const e = j.entry?.[0]
      if (!e) return { found: false, hash }
      return {
        found: true,
        hash,
        displayName: String(e.displayName ?? e.preferredUsername ?? ''),
        profileUrl: String(e.profileUrl ?? `https://gravatar.com/${hash}`),
        location: String(e.currentLocation ?? ''),
        about: String(e.aboutMe ?? ''),
        accounts: ((e.accounts as Record<string, unknown>[]) ?? []).map((a) => ({
          label: String(a.shortname ?? a.name ?? a.domain ?? 'account'),
          url: String(a.url ?? '')
        })),
        photos: ((e.photos as Record<string, unknown>[]) ?? []).map((p) => String(p.value ?? '')).filter(Boolean)
      }
    } catch {
      return { found: false, hash }
    }
  })

  // Have I Been Pwned breach lookup for an email (requires a paid HIBP key).
  ipcMain.handle('intel:hibp', async (_e, email: string, key: string) => {
    if (!key) return { ok: false, error: 'Add a Have I Been Pwned API key in Settings.' }
    try {
      const res = await net.fetch(
        `https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(email)}?truncateResponse=false`,
        { headers: { 'hibp-api-key': key, 'User-Agent': 'GhostWire-OSINT' } }
      )
      if (res.status === 404) return { ok: true, breaches: [] }
      if (res.status === 401) return { ok: false, error: 'HIBP key rejected (401).' }
      if (res.status === 429) return { ok: false, error: 'HIBP rate limit — wait a moment.' }
      if (!res.ok) return { ok: false, error: `HIBP HTTP ${res.status}` }
      const arr = (await res.json()) as Record<string, unknown>[]
      return {
        ok: true,
        breaches: arr.map((b) => ({
          name: String(b.Title ?? b.Name ?? ''),
          date: String(b.BreachDate ?? ''),
          count: Number(b.PwnCount ?? 0),
          classes: ((b.DataClasses as string[]) ?? []).join(', ')
        }))
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Hunter.io domain search — given a company name or domain, return the people /
  // email addresses Hunter knows about (name, role, department, confidence).
  ipcMain.handle('intel:hunterDomain', async (_e, query: string, key: string) => {
    if (!key) return { ok: false, error: 'Add a Hunter.io API key in Settings → API keys.' }
    const q = String(query ?? '').trim()
    if (!q) return { ok: false, error: 'Enter a company name or domain.' }
    const isDomain = /^[^\s@]+\.[^\s@]+$/.test(q) && !q.includes(' ')
    const param = isDomain ? `domain=${encodeURIComponent(q)}` : `company=${encodeURIComponent(q)}`
    try {
      const res = await net.fetch(
        `https://api.hunter.io/v2/domain-search?${param}&limit=100&api_key=${encodeURIComponent(key)}`,
        { headers: { Accept: 'application/json' } }
      )
      const j = (await res.json()) as {
        data?: Record<string, unknown>
        meta?: { results?: number }
        errors?: { details?: string }[]
      }
      if (!res.ok) return { ok: false, error: j?.errors?.[0]?.details ?? `Hunter HTTP ${res.status}` }
      const d = (j.data ?? {}) as Record<string, unknown>
      const emails = ((d.emails as Record<string, unknown>[]) ?? []).map((e) => ({
        email: String(e.value ?? ''),
        firstName: (e.first_name as string) ?? '',
        lastName: (e.last_name as string) ?? '',
        position: (e.position as string) ?? '',
        department: (e.department as string) ?? '',
        seniority: (e.seniority as string) ?? '',
        type: (e.type as string) ?? '',
        confidence: typeof e.confidence === 'number' ? e.confidence : undefined,
        linkedin: (e.linkedin as string) ?? ''
      }))
      return {
        ok: true,
        domain: (d.domain as string) ?? '',
        organization: (d.organization as string) ?? '',
        pattern: (d.pattern as string) ?? '',
        total: j.meta?.results ?? emails.length,
        emails
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Email Hippo — verify whether a mailbox actually exists (deliverability).
  ipcMain.handle('intel:verifyEmail', async (_e, emailAddr: string, key: string) => {
    if (!key) return { ok: false, error: 'Add an Email Hippo API key in Settings → API keys.' }
    const addr = String(emailAddr ?? '').trim()
    if (!addr) return { ok: false, error: 'No email address.' }
    try {
      const res = await net.fetch(
        `https://api.hippoapi.com/v3/more/json/${encodeURIComponent(key)}/${encodeURIComponent(addr)}`,
        { headers: { Accept: 'application/json' } }
      )
      const j = (await res.json()) as Record<string, unknown>
      if (!res.ok) return { ok: false, error: (j?.message as string) ?? `Email Hippo HTTP ${res.status}` }
      const ev = (j.emailVerification as Record<string, unknown>) ?? {}
      const mb = (ev.mailboxVerification as Record<string, unknown>) ?? {}
      const trust = (j.hippoTrust as Record<string, unknown>) ?? {}
      const result = String(mb.result ?? '').toLowerCase()
      const status = result === 'ok' ? 'deliverable' : result === 'bad' ? 'undeliverable' : result ? 'risky' : 'unknown'
      const flag = (...keys: string[]): boolean => keys.some((k) => mb[k] === true || ev[k] === true)
      return {
        ok: true,
        status,
        reason: (mb.reason as string) ?? '',
        score: typeof trust.score === 'number' ? trust.score : undefined,
        level: (trust.level as string) ?? '',
        disposable: flag('isDisposable', 'isDisposableEmailAddress'),
        role: flag('isRoleAccount', 'isRole'),
        free: flag('isFreeMail', 'isFreeEmailAddress', 'isWellKnownEmailServiceProvider'),
        catchAll: flag('isCatchAll', 'isCatchAllDomain')
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // ===== Sherlock — hunt a username across ~480 sites (bundled Sherlock DB) =====
  interface SherlockSite {
    url: string
    urlMain?: string
    urlProbe?: string
    errorType?: string
    errorMsg?: string | string[]
    errorUrl?: string
    errorCode?: number | number[]
    regexCheck?: string
    headers?: Record<string, string>
    request_method?: string
    request_payload?: unknown
  }
  const SHERLOCK = sherlockData as unknown as Record<string, SherlockSite>
  const SHERLOCK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

  ipcMain.handle('intel:sherlockSites', () =>
    Object.entries(SHERLOCK)
      .filter(([n, s]) => n !== '$schema' && s && typeof s.url === 'string' && s.url.includes('{}'))
      .map(([name, s]) => ({ name, url: s.url }))
  )

  // Check one site for a username using Sherlock's detection method.
  ipcMain.handle('intel:sherlockCheck', async (_e, name: string, username: string) => {
    const s = SHERLOCK[name]
    const display = s?.url ? s.url.replace('{}', username) : ''
    if (!s || !s.url) return { found: false, url: display, status: 0 }
    if (s.regexCheck) {
      try {
        if (!new RegExp(s.regexCheck).test(username)) return { found: false, url: display, status: 0, invalid: true }
      } catch {
        /* bad regex — ignore */
      }
    }
    const probeUrl = (s.urlProbe || s.url).replace('{}', username)
    const headers: Record<string, string> = { 'User-Agent': SHERLOCK_UA, ...(s.headers ?? {}) }
    const init: { method: string; headers: Record<string, string>; body?: string } = {
      method: (s.request_method || 'GET').toUpperCase(),
      headers
    }
    if (s.request_payload != null) {
      init.body = JSON.stringify(s.request_payload).replace('{}', username)
      headers['Content-Type'] = headers['Content-Type'] || 'application/json'
    }
    try {
      const res = (await Promise.race([
        net.fetch(probeUrl, init),
        new Promise((_r, rej) => setTimeout(() => rej(new Error('timeout')), 12000))
      ])) as Response
      const status = res.status
      let found: boolean
      if (s.errorType === 'message') {
        const body = await res.text()
        const msgs = Array.isArray(s.errorMsg) ? s.errorMsg : s.errorMsg ? [s.errorMsg] : []
        found = res.ok && !msgs.some((m) => body.includes(m))
      } else if (s.errorType === 'response_url') {
        const errUrl = s.errorUrl ? s.errorUrl.replace('{}', username) : ''
        found = res.ok && (!errUrl || !res.url.startsWith(errUrl))
      } else {
        const codes = Array.isArray(s.errorCode) ? s.errorCode : typeof s.errorCode === 'number' ? [s.errorCode] : []
        found = status >= 200 && status < 300 && !codes.includes(status)
      }
      return { found, url: display, status }
    } catch {
      return { found: false, url: display, status: 0 }
    }
  })

  // WiGLE — geolocate WiFi networks by SSID or BSSID (needs a WiGLE API token).
  ipcMain.handle('intel:wigle', async (_e, query: string, kind: 'ssid' | 'bssid', key: string) => {
    if (!key) return { ok: false, error: 'Add a WiGLE API token in Settings → API keys.' }
    const q = String(query ?? '').trim()
    if (!q) return { ok: false, error: 'Enter an SSID or BSSID.' }
    // WiGLE uses HTTP Basic auth. Accept the "Encoded for use" token, or "Name:Token".
    const auth = key.includes(':') ? Buffer.from(key.trim()).toString('base64') : key.trim()
    const param = kind === 'bssid' ? `netid=${encodeURIComponent(q)}` : `ssid=${encodeURIComponent(q)}`
    try {
      const res = await net.fetch(`https://api.wigle.net/api/v2/network/search?${param}&resultsPerPage=50`, {
        headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' }
      })
      if (res.status === 401) return { ok: false, error: 'WiGLE token rejected (401). Use the "Encoded for use" token, or "API Name:API Token".' }
      if (res.status === 429) return { ok: false, error: 'WiGLE daily query limit reached.' }
      const j = (await res.json().catch(() => ({}))) as {
        success?: boolean
        message?: string
        totalResults?: number
        results?: Record<string, unknown>[]
      }
      if (!res.ok || j.success === false) return { ok: false, error: j.message || `WiGLE HTTP ${res.status}` }
      const results = (j.results ?? [])
        .map((r) => ({
          ssid: String(r.ssid ?? ''),
          bssid: String(r.netid ?? ''),
          lat: Number(r.trilat),
          lng: Number(r.trilong),
          encryption: String(r.encryption ?? ''),
          channel: r.channel != null ? Number(r.channel) : undefined,
          lastSeen: String(r.lastupdt ?? ''),
          place: [r.city, r.region, r.country].filter(Boolean).join(', ')
        }))
        .filter((r) => isFinite(r.lat) && isFinite(r.lng))
      return { ok: true, total: j.totalResults ?? results.length, results }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Shodan host/domain intelligence (verbose) — needs a Shodan API key.
  ipcMain.handle('intel:shodan', async (_e, target: string, key: string) => {
    if (!key) return { ok: false, error: 'Add a Shodan API key in Settings → API keys.' }
    const t = String(target ?? '').trim()
    if (!t) return { ok: false, error: 'No target.' }
    const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(t) || t.includes(':')
    const k = encodeURIComponent(key)
    let ip = t
    let subdomains: string[] | undefined
    try {
      if (!isIp) {
        const r = await net.fetch(`https://api.shodan.io/dns/resolve?hostnames=${encodeURIComponent(t)}&key=${k}`)
        if (r.status === 401) return { ok: false, error: 'Shodan key rejected (401).' }
        const j = (await r.json().catch(() => ({}))) as Record<string, string>
        ip = j[t] || ''
        try {
          const dr = await net.fetch(`https://api.shodan.io/dns/domain/${encodeURIComponent(t)}?key=${k}`)
          if (dr.ok) {
            const dj = (await dr.json()) as { subdomains?: string[] }
            subdomains = (dj.subdomains ?? []).slice(0, 60)
          }
        } catch {
          /* domain endpoint may need membership */
        }
        if (!ip) return { ok: true, ip: '', hostnames: [], ports: [], services: [], vulns: [], tags: [], subdomains, note: 'Shodan has no resolved IP for this domain.' }
      }
      const res = await net.fetch(`https://api.shodan.io/shodan/host/${encodeURIComponent(ip)}?key=${k}`)
      if (res.status === 401) return { ok: false, error: 'Shodan key rejected (401).' }
      if (res.status === 404) return { ok: true, ip, hostnames: [], ports: [], services: [], vulns: [], tags: [], subdomains, note: 'No Shodan data for this host.' }
      const j = (await res.json()) as Record<string, unknown>
      if (!res.ok) return { ok: false, error: (j?.error as string) ?? `Shodan HTTP ${res.status}` }
      const services = ((j.data as Record<string, unknown>[]) ?? []).slice(0, 40).map((s) => ({
        port: Number(s.port ?? 0),
        transport: String(s.transport ?? ''),
        product: String(s.product ?? ''),
        version: String(s.version ?? ''),
        module: String((s._shodan as { module?: string })?.module ?? ''),
        banner: String(s.data ?? '').slice(0, 280).trim()
      }))
      const vulns = Array.isArray(j.vulns) ? (j.vulns as string[]) : Object.keys((j.vulns as object) ?? {})
      return {
        ok: true,
        ip: String(j.ip_str ?? ip),
        org: String(j.org ?? ''),
        isp: String(j.isp ?? ''),
        asn: String(j.asn ?? ''),
        os: String(j.os ?? ''),
        country: String(j.country_name ?? ''),
        city: String(j.city ?? ''),
        lastUpdate: String(j.last_update ?? ''),
        hostnames: (j.hostnames as string[]) ?? [],
        ports: (j.ports as number[]) ?? [],
        services,
        vulns,
        tags: (j.tags as string[]) ?? [],
        subdomains
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Resolve a Facebook numeric ID <-> vanity from a profile URL/username.
  ipcMain.handle('intel:facebookId', async (_e, input: string) => {
    const raw = String(input ?? '').trim()
    if (!raw) return { ok: false, error: 'Enter a Facebook profile URL or username.' }
    const FB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    let id = ''
    let vanity = ''
    // Pull whatever we can straight from the input.
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw)
        const idp = u.searchParams.get('id')
        if (idp && /^\d+$/.test(idp)) id = idp
        const seg = u.pathname.split('/').filter(Boolean)[0] ?? ''
        if (/^\d+$/.test(seg)) id = seg
        else if (seg && seg !== 'profile.php') vanity = decodeURIComponent(seg).replace(/^@/, '')
      } catch {
        /* not a URL */
      }
    } else if (/^\d+$/.test(raw)) id = raw
    else vanity = raw.replace(/^@/, '')

    const parse = (html: string): void => {
      if (!id) {
        const m =
          html.match(/"userID":"(\d+)"/) ||
          html.match(/"entity_id":"(\d+)"/) ||
          html.match(/"pageID":"(\d+)"/) ||
          html.match(/"actorID":"(\d+)"/) ||
          html.match(/fb:\/\/(?:profile|page|group)\/(\d+)/) ||
          html.match(/profile_id=(\d+)/) ||
          html.match(/"identifier":(\d+)/)
        if (m) id = m[1]
      }
      if (!vanity) {
        const v =
          html.match(/"vanity":"([^"]+)"/) ||
          html.match(/content="https:\/\/www\.facebook\.com\/([^"/?]+)\/?"/) ||
          html.match(/"username":"([^"]+)"/)
        if (v && !/^profile\.php/.test(v[1]) && !/^\d+$/.test(v[1])) vanity = v[1]
      }
    }

    // Best-effort server fetch (Facebook often walls this — the in-app "grab from
    // the open tab" path is more reliable).
    if (!id || !vanity) {
      const targets = vanity
        ? [`https://www.facebook.com/${encodeURIComponent(vanity)}`, `https://mbasic.facebook.com/${encodeURIComponent(vanity)}`]
        : id
          ? [`https://www.facebook.com/profile.php?id=${id}`]
          : []
      for (const t of targets) {
        try {
          const res = await net.fetch(t, { headers: { 'User-Agent': FB_UA, 'Accept-Language': 'en-US,en;q=0.9' } })
          if (res.ok) {
            parse(await res.text())
            if (id && vanity) break
          }
        } catch {
          /* try next */
        }
      }
    }
    if (!id && !vanity) return { ok: false, error: 'Could not resolve. Facebook likely requires login — open the profile in the in-app browser and use “Grab from open tab”, or try the lookup-id.com fallback.' }
    return { ok: true, id, vanity }
  })

  // Resolve an Instagram numeric ID <-> username from a profile URL/username.
  ipcMain.handle('intel:instagramId', async (_e, input: string) => {
    const raw = String(input ?? '').trim()
    if (!raw) return { ok: false, error: 'Enter an Instagram profile URL or username.' }
    const IG_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    let id = ''
    let user = ''
    if (/^https?:\/\//i.test(raw)) {
      try {
        user = new URL(raw).pathname.split('/').filter(Boolean)[0] ?? ''
      } catch {
        /* not a URL */
      }
    } else if (/^\d+$/.test(raw)) id = raw
    else user = raw.replace(/^@/, '')

    const parse = (html: string): void => {
      if (!id) {
        const m =
          html.match(/instagram:\/\/user\?id=(\d+)/) ||
          html.match(/"profile_id":"(\d+)"/) ||
          html.match(/"owner":\{"id":"(\d+)"/) ||
          html.match(/"user_id":"(\d+)"/) ||
          html.match(/profilePage_(\d+)/) ||
          html.match(/"id":"(\d+)","username"/)
        if (m) id = m[1]
      }
      if (!user) {
        const v = html.match(/"username":"([^"]+)"/)
        if (v) user = v[1]
      }
    }
    if (user && !id) {
      for (const t of [`https://www.instagram.com/${encodeURIComponent(user)}/`, `https://imginn.com/${encodeURIComponent(user)}/`]) {
        try {
          const res = await net.fetch(t, { headers: { 'User-Agent': IG_UA, 'Accept-Language': 'en-US,en;q=0.9' } })
          if (res.ok) {
            parse(await res.text())
            if (id) break
          }
        } catch {
          /* try next */
        }
      }
    }
    if (!id && !user) return { ok: false, error: 'Could not resolve. Instagram requires login — open the profile in the in-app browser and use “Grab from open tab”.' }
    return { ok: true, id, vanity: user }
  })

  // LeakCheck public API (no key) — which breaches an email/username appears in.
  ipcMain.handle('intel:leakcheck', async (_e, query: string) => {
    const q = String(query ?? '').trim()
    if (!q) return { ok: false, error: 'No query.' }
    try {
      const res = await net.fetch(`https://leakcheck.io/api/public?check=${encodeURIComponent(q)}`, {
        headers: { Accept: 'application/json' }
      })
      const j = (await res.json()) as {
        success?: boolean
        error?: string
        found?: number
        fields?: string[]
        sources?: { name?: string; date?: string }[]
      }
      if (j?.success === false) {
        const err = String(j.error ?? '')
        if (/limit|rate|too many|commercial/i.test(err)) return { ok: false, error: 'LeakCheck rate limit — wait a moment.' }
        return { ok: true, found: 0, fields: [], sources: [] } // "Not found"
      }
      return {
        ok: true,
        found: j.found ?? 0,
        fields: j.fields ?? [],
        sources: (j.sources ?? []).map((s) => ({ name: String(s.name ?? ''), date: String(s.date ?? '') }))
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Hudson Rock Cavalier (no key) — is this email tied to an info-stealer infection?
  ipcMain.handle('intel:hudsonrock', async (_e, email: string) => {
    const addr = String(email ?? '').trim()
    if (!addr) return { ok: false, error: 'No email.' }
    try {
      const res = await net.fetch(
        `https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-email?email=${encodeURIComponent(addr)}`,
        { headers: { Accept: 'application/json' } }
      )
      const j = (await res.json()) as { message?: string; stealers?: Record<string, unknown>[] }
      const stealers = Array.isArray(j?.stealers) ? j.stealers : []
      return {
        ok: true,
        infected: stealers.length > 0,
        message: String(j?.message ?? ''),
        stealers: stealers.slice(0, 25).map((s) => ({
          date: String(s.date_compromised ?? ''),
          os: String(s.operating_system ?? ''),
          computer: String(s.computer_name ?? ''),
          userServices: Number(s.total_user_services ?? 0),
          corpServices: Number(s.total_corporate_services ?? 0)
        }))
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // DeHashed v2 API — POST with Dehashed-Api-Key header, JSON body.
  // /v2/info/user returns current credits for free (no search credit spent).
  ipcMain.handle('intel:dehashed', async (_e, query: string, key: string) => {
    if (!key) return { ok: false, error: 'Add your DeHashed API key in Settings → API keys.' }
    const q = String(query ?? '').trim()
    if (!q) return { ok: false, error: 'No query.' }
    const k = key.trim()
    try {
      const res = await net.fetch('https://api.dehashed.com/v2/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Dehashed-Api-Key': k
        },
        body: JSON.stringify({ query: q, page: 1, size: 100, wildcard: false, regex: false, de_dupe: true })
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        if (res.status === 401) return { ok: false, error: 'Invalid DeHashed API key. Check Settings → API keys.' }
        if (res.status === 403) return { ok: false, error: 'DeHashed: insufficient credits.' }
        return { ok: false, error: `DeHashed error ${res.status}: ${text.slice(0, 120)}` }
      }
      const j = (await res.json()) as {
        balance?: number
        total?: number
        entries?: Record<string, unknown>[]
      }
      const first = (v: unknown): string => {
        if (Array.isArray(v) && v.length > 0) return String(v[0])
        if (v != null && !Array.isArray(v)) return String(v)
        return ''
      }
      const all = (v: unknown): string[] => {
        if (Array.isArray(v)) return v.map(String).filter(Boolean)
        if (v != null) return [String(v)]
        return []
      }
      return {
        ok: true,
        total: Number(j.total ?? 0),
        balance: j.balance != null ? Number(j.balance) : null,
        entries: (j.entries ?? []).slice(0, 100).map((e) => ({
          id: first(e.id),
          email: first(e.email),
          ip_address: first(e.ip_address),
          username: first(e.username),
          password: first(e.password),
          hashed_password: all(e.hashed_password).join(' | '),
          name: first(e.name),
          vin: first(e.vin),
          address: first(e.address),
          phone: first(e.phone),
          database_name: first(e.database_name)
        }))
      }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Free balance check — /v2/info/user costs no credits.
  ipcMain.handle('intel:dehashedBalance', async (_e, key: string) => {
    if (!key) return null
    try {
      const res = await net.fetch('https://api.dehashed.com/v2/info/user', {
        headers: { 'Dehashed-Api-Key': key.trim() }
      })
      if (!res.ok) return null
      const j = (await res.json()) as { search_credits?: number }
      return j.search_credits != null ? Number(j.search_credits) : null
    } catch {
      return null
    }
  })

  // Reddit archive lookup — recover a deleted post/comment author or a user's
  // activity from PullPush + Arctic Shift. These mirrors keep a copy of the
  // ORIGINAL author/body captured before deletion, so "[deleted]" content on
  // live Reddit can still be attributed.
  ipcMain.handle('intel:reddit', async (_e, input: string, mode: 'thread' | 'user') => {
    const raw = String(input ?? '').trim()
    if (!raw) return { ok: false, error: 'Enter a Reddit URL, post id, or username.' }

    // Decide what we're looking at. A URL always wins over the mode hint.
    let kind: 'thread' | 'user' = mode === 'user' ? 'user' : 'thread'
    let id = ''
    let name = ''
    let mc: RegExpMatchArray | null
    if ((mc = raw.match(/comments\/([a-z0-9]+)/i))) {
      kind = 'thread'
      id = mc[1].toLowerCase()
    } else if ((mc = raw.match(/(?:^|reddit\.com\/|\/)(?:u|user)\/([A-Za-z0-9_-]+)/i))) {
      kind = 'user'
      name = mc[1]
    } else {
      const bare = raw.replace(/^\/+|\/+$/g, '').replace(/^u\//i, '')
      if (mode === 'thread') {
        kind = 'thread'
        id = bare.toLowerCase()
      } else {
        kind = 'user'
        name = bare
      }
    }

    const mapSub = (x: Record<string, unknown>): RedditItem => ({
      kind: 'submission',
      id: String(x.id ?? ''),
      author: String(x.author ?? '[unknown]'),
      authorFullname: x.author_fullname ? String(x.author_fullname) : undefined,
      subreddit: String(x.subreddit ?? ''),
      title: String(x.title ?? ''),
      body: String(x.selftext ?? ''),
      created: Number(x.created_utc ?? 0),
      score: Number(x.score ?? 0),
      permalink: x.permalink ? `https://www.reddit.com${x.permalink}` : `https://redd.it/${x.id ?? ''}`
    })
    const mapCom = (x: Record<string, unknown>): RedditItem => ({
      kind: 'comment',
      id: String(x.id ?? ''),
      author: String(x.author ?? '[unknown]'),
      authorFullname: x.author_fullname ? String(x.author_fullname) : undefined,
      subreddit: String(x.subreddit ?? ''),
      body: String(x.body ?? ''),
      created: Number(x.created_utc ?? 0),
      score: Number(x.score ?? 0),
      permalink: x.permalink ? `https://www.reddit.com${x.permalink}` : `https://www.reddit.com/comments/${x.link_id ? String(x.link_id).replace(/^t3_/, '') : ''}//${x.id ?? ''}`
    })
    const getJson = async (url: string): Promise<Record<string, unknown>[]> => {
      try {
        const res = await net.fetch(url, { headers: { Accept: 'application/json' } })
        if (!res.ok) return []
        const j = (await res.json()) as { data?: unknown }
        const d = j?.data ?? j
        return Array.isArray(d) ? (d as Record<string, unknown>[]) : d ? [d as Record<string, unknown>] : []
      } catch {
        return []
      }
    }

    try {
      if (kind === 'thread') {
        if (!id) return { ok: false, error: 'Could not find a post id in that input.' }
        // Submission: PullPush first, Arctic Shift as fallback/confirmation.
        let subs = await getJson(`https://api.pullpush.io/reddit/submission/search?ids=${id}`)
        let source = subs.length ? 'PullPush' : ''
        if (!subs.length) {
          subs = await getJson(`https://arctic-shift.photon-reddit.com/api/posts/ids?ids=${id}`)
          if (subs.length) source = 'Arctic Shift'
        }
        // Thread comments (recovers deleted commenters), best-scored first.
        const coms = await getJson(`https://api.pullpush.io/reddit/comment/search?link_id=t3_${id}&size=100&sort=desc&sort_type=score`)
        if (!subs.length && !coms.length) return { ok: false, error: 'No archived copy found for that post.' }
        return {
          ok: true,
          mode: 'thread',
          submission: subs.length ? mapSub(subs[0]) : undefined,
          items: coms.map(mapCom).filter((c) => c.id),
          source: source || 'PullPush'
        }
      }

      // User mode — recent submissions + comments from the archive.
      const cleanName = name.replace(/^\/+/, '').trim()
      if (!cleanName) return { ok: false, error: 'Enter a username.' }
      const [subs, coms] = await Promise.all([
        getJson(`https://api.pullpush.io/reddit/submission/search?author=${encodeURIComponent(cleanName)}&size=25&sort=desc`),
        getJson(`https://api.pullpush.io/reddit/comment/search?author=${encodeURIComponent(cleanName)}&size=25&sort=desc`)
      ])
      const items = [...subs.map(mapSub), ...coms.map(mapCom)]
        .filter((i) => i.id)
        .sort((a, b) => b.created - a.created)
        .slice(0, 50)
      if (!items.length) return { ok: false, error: `No archived activity found for u/${cleanName}.` }
      const fullname = items.find((i) => i.authorFullname)?.authorFullname
      return { ok: true, mode: 'user', username: cleanName, authorFullname: fullname, items, source: 'PullPush' }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // X / Twitter post lookup via fxtwitter's public API — no auth or key needed.
  // Accepts any x.com / twitter.com post URL or a bare tweet ID.
  ipcMain.handle('intel:xpost', async (_e, inputRaw: string) => {
    const raw = String(inputRaw ?? '').trim()
    if (!raw) return { ok: false, error: 'Enter an X / Twitter post URL or tweet ID.' }

    // Extract tweet ID from various URL forms or treat bare digits as the ID.
    let tweetId = ''
    let mc: RegExpMatchArray | null
    if ((mc = raw.match(/(?:x\.com|twitter\.com)\/[^/]+\/status\/(\d+)/i))) {
      tweetId = mc[1]
    } else if (/^\d+$/.test(raw)) {
      tweetId = raw
    } else {
      return { ok: false, error: 'Could not find a tweet ID in that input. Paste the full post URL or bare numeric ID.' }
    }

    try {
      const res = await net.fetch(`https://api.fxtwitter.com/status/${tweetId}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'GhostWire/1 (OSINT research tool)' }
      })
      if (res.status === 404) return { ok: false, error: 'Tweet not found — it may have been deleted or the ID is wrong.' }
      if (!res.ok) return { ok: false, error: `fxtwitter returned ${res.status}.` }

      const body = (await res.json()) as { tweet?: Record<string, unknown>; status?: number; message?: string }
      if (body.status === 404) return { ok: false, error: 'Tweet not found — it may have been deleted or the ID is wrong.' }
      const t = body.tweet as Record<string, unknown> | undefined
      if (!t) return { ok: false, error: 'Unexpected response from fxtwitter.' }

      const author = (t.author as Record<string, unknown>) ?? {}
      const mediaItems = ((t.media as Record<string, unknown>)?.all as Record<string, unknown>[]) ?? []
      const mediaUrls = mediaItems.map((m) => String(m.url ?? m.thumbnail_url ?? '')).filter(Boolean)

      const mapTweet = (x: Record<string, unknown>): import('../shared/types').XPostTweet => {
        const a = (x.author as Record<string, unknown>) ?? {}
        const mi = ((x.media as Record<string, unknown>)?.all as Record<string, unknown>[]) ?? []
        return {
          id: String(x.id ?? ''),
          text: String(x.text ?? ''),
          author: String(a.screen_name ?? a.login ?? ''),
          authorName: String(a.name ?? ''),
          authorId: String(a.id ?? ''),
          authorUrl: `https://x.com/${String(a.screen_name ?? '')}`,
          created: String(x.created_at ?? ''),
          lang: x.lang ? String(x.lang) : undefined,
          likes: Number(x.likes ?? 0),
          retweets: Number(x.retweets ?? 0),
          replies: Number(x.replies ?? 0),
          views: x.views ? Number(x.views) : undefined,
          mediaUrls: mi.map((m) => String(m.url ?? m.thumbnail_url ?? '')).filter(Boolean),
          permalinkUrl: String(x.url ?? `https://x.com/${String(a.screen_name ?? '')}/status/${String(x.id ?? '')}`)
        }
      }

      const tweet: import('../shared/types').XPostTweet = {
        id: tweetId,
        text: String(t.text ?? ''),
        author: String((author as Record<string, unknown>).screen_name ?? (author as Record<string, unknown>).login ?? ''),
        authorName: String((author as Record<string, unknown>).name ?? ''),
        authorId: String((author as Record<string, unknown>).id ?? ''),
        authorUrl: `https://x.com/${String((author as Record<string, unknown>).screen_name ?? '')}`,
        created: String(t.created_at ?? ''),
        lang: t.lang ? String(t.lang) : undefined,
        likes: Number(t.likes ?? 0),
        retweets: Number(t.retweets ?? 0),
        replies: Number(t.replies ?? 0),
        views: t.views ? Number(t.views) : undefined,
        mediaUrls,
        quotedTweet: t.quote ? mapTweet(t.quote as Record<string, unknown>) : undefined,
        permalinkUrl: String(t.url ?? `https://x.com/${String((author as Record<string, unknown>).screen_name ?? '')}/status/${tweetId}`)
      }

      return { ok: true, tweet }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    }
  })

  // Automated passive domain recon — runs the equivalent of subfinder +
  // assetfinder + amass (passive) + httprobe together: pull subdomains from
  // several free certificate-transparency / passive-DNS sources, fold in DNS +
  // RDAP WHOIS, then probe every host for HTTP(S) liveness and grab its title.
  // No API key, no external binaries.
  ipcMain.handle('intel:reconDomain', async (_e, domainRaw: string) => {
    const domain = String(domainRaw ?? '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
    const blank = { whois: { registrar: '', created: '', expires: '', org: '', nameservers: [] }, dns: { a: [], mx: [], ns: [], txt: [] }, ips: [], hosts: [], emails: [], sources: {} }
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) return { ok: false, error: 'Enter a valid domain (e.g. example.com).', domain, ...blank }

    const isHost = (h: string): boolean => !!h && !h.includes('*') && (h === domain || h.endsWith('.' + domain)) && /^[a-z0-9.-]+$/.test(h)
    const clean = (s: string): string => s.trim().toLowerCase().replace(/^\*\.?/, '')
    const subs = new Set<string>()
    const ipHints = new Map<string, string>()
    const sources: Record<string, number> = {}

    const getJson = async (url: string, headers?: Record<string, string>): Promise<unknown> => {
      try {
        const r = await net.fetch(url, { headers: { Accept: 'application/json', ...headers } })
        return r.ok ? await r.json() : null
      } catch {
        return null
      }
    }
    const getText = async (url: string): Promise<string> => {
      try {
        const r = await net.fetch(url)
        return r.ok ? await r.text() : ''
      } catch {
        return ''
      }
    }
    const dohA = async (name: string): Promise<string[]> => {
      const j = (await getJson(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=A`)) as { Answer?: { type?: number; data?: string }[] } | null
      return (j?.Answer ?? []).filter((a) => a.type === 1).map((a) => String(a.data ?? '')).filter(Boolean)
    }
    const dohVals = async (name: string, type: string, code: number): Promise<string[]> => {
      const j = (await getJson(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`)) as { Answer?: { type?: number; data?: string }[] } | null
      return (j?.Answer ?? []).filter((a) => a.type === code).map((a) => String(a.data ?? '').replace(/"/g, '').trim()).filter(Boolean)
    }

    const track = (label: string, fn: () => void): void => {
      const before = subs.size
      fn()
      sources[label] = subs.size - before
    }

    // ---- Passive subdomain sources (run concurrently) ----
    const [crt, ht, otx, certs, wayback, urlscan, rapiddns, a, mx, ns, txt, rdap] = await Promise.all([
      getJson(`https://crt.sh/?q=${encodeURIComponent('%.' + domain)}&output=json`),
      getText(`https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`),
      getJson(`https://otx.alienvault.com/api/v1/indicators/domain/${encodeURIComponent(domain)}/passive_dns`),
      getJson(`https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names`),
      getText(`https://web.archive.org/cdx/search/cdx?url=*.${encodeURIComponent(domain)}&output=text&fl=original&collapse=urlkey&limit=8000`),
      getJson(`https://urlscan.io/api/v1/search/?q=domain:${encodeURIComponent(domain)}&size=200`),
      getText(`https://rapiddns.io/subdomain/${encodeURIComponent(domain)}?full=1`),
      dohVals(domain, 'A', 1),
      dohVals(domain, 'MX', 15),
      dohVals(domain, 'NS', 2),
      dohVals(domain, 'TXT', 16),
      getJson(`https://rdap.org/domain/${encodeURIComponent(domain)}`)
    ])

    track('crt.sh', () => {
      for (const row of (Array.isArray(crt) ? crt : []) as { name_value?: string }[])
        for (const nm of String(row.name_value ?? '').split('\n')) {
          const h = clean(nm)
          if (isHost(h)) subs.add(h)
        }
    })
    track('hackertarget', () => {
      if (ht && !/error|API count exceeded/i.test(ht))
        for (const line of ht.split('\n')) {
          const [h, ip] = line.split(',')
          const host = clean(h ?? '')
          if (isHost(host)) {
            subs.add(host)
            if (ip?.trim()) ipHints.set(host, ip.trim())
          }
        }
    })
    track('alienvault', () => {
      for (const r of ((otx as { passive_dns?: { hostname?: string; address?: string }[] } | null)?.passive_dns ?? [])) {
        const host = clean(String(r.hostname ?? ''))
        if (isHost(host)) {
          subs.add(host)
          if (r.address) ipHints.set(host, String(r.address))
        }
      }
    })
    track('certspotter', () => {
      for (const r of (Array.isArray(certs) ? certs : []) as { dns_names?: string[] }[])
        for (const nm of r.dns_names ?? []) {
          const h = clean(nm)
          if (isHost(h)) subs.add(h)
        }
    })
    track('wayback', () => {
      for (const line of (wayback || '').split('\n')) {
        const h = clean(line.match(/^https?:\/\/([^/:\s]+)/i)?.[1] ?? '')
        if (isHost(h)) subs.add(h)
      }
    })
    track('urlscan', () => {
      const results = (urlscan as { results?: { page?: { domain?: string }; task?: { domain?: string } }[] } | null)?.results ?? []
      for (const r of results)
        for (const d of [r.page?.domain, r.task?.domain]) {
          const h = clean(String(d ?? ''))
          if (isHost(h)) subs.add(h)
        }
    })
    track('rapiddns', () => {
      const re = new RegExp('[a-z0-9_-]+(?:\\.[a-z0-9_-]+)*\\.' + domain.replace(/\./g, '\\.'), 'gi')
      for (const m of (rapiddns || '').matchAll(re)) {
        const h = clean(m[0])
        if (isHost(h)) subs.add(h)
      }
    })

    // ---- WHOIS (RDAP) ----
    const whois = { registrar: '', created: '', expires: '', org: '', nameservers: [] as string[] }
    const emails = new Set<string>()
    if (rdap && typeof rdap === 'object') {
      const r = rdap as Record<string, unknown>
      const events = (r.events as { eventAction?: string; eventDate?: string }[]) ?? []
      whois.created = events.find((e) => e.eventAction === 'registration')?.eventDate ?? ''
      whois.expires = events.find((e) => e.eventAction === 'expiration')?.eventDate ?? ''
      whois.nameservers = ((r.nameservers as { ldhName?: string }[]) ?? []).map((x) => String(x.ldhName ?? '').toLowerCase()).filter(Boolean)
      const entities = (r.entities as { roles?: string[]; vcardArray?: unknown[] }[]) ?? []
      const vcardField = (ent: { vcardArray?: unknown[] } | undefined, name: string): string => {
        const vcard = ent?.vcardArray?.[1] as unknown[] | undefined
        const f = (vcard ?? []).find((v) => Array.isArray(v) && v[0] === name) as unknown[] | undefined
        return f ? String(f[3] ?? '') : ''
      }
      whois.registrar = vcardField(entities.find((e) => e.roles?.includes('registrar')), 'fn')
      const reg = entities.find((e) => e.roles?.includes('registrant'))
      whois.org = vcardField(reg, 'org') || vcardField(reg, 'fn')
      for (const ent of entities) {
        const em = vcardField(ent, 'email')
        if (em && em.includes('@')) emails.add(em.toLowerCase())
      }
    }

    // ---- Active DNS brute of common names (amass-enum style) ----
    // Skip when the domain has a wildcard record (every name would "resolve"),
    // which would produce nothing but false positives.
    let bruteCount = 0
    const wildcard = await dohA(`gw-no-such-host-${Date.now()}.${domain}`)
    if (!wildcard.length) {
      const NAMES = [
        'www', 'mail', 'webmail', 'smtp', 'pop', 'imap', 'ns1', 'ns2', 'mx', 'ftp', 'sftp', 'vpn', 'remote', 'portal',
        'admin', 'api', 'dev', 'staging', 'stage', 'test', 'uat', 'qa', 'beta', 'app', 'apps', 'm', 'mobile', 'shop',
        'store', 'blog', 'news', 'support', 'help', 'docs', 'status', 'cdn', 'static', 'assets', 'img', 'images', 'media',
        'files', 'download', 'secure', 'login', 'auth', 'sso', 'dashboard', 'panel', 'cpanel', 'whm', 'git', 'gitlab',
        'jenkins', 'ci', 'jira', 'wiki', 'demo', 'internal', 'intranet', 'owa', 'autodiscover', 'exchange', 'gateway',
        'proxy', 'db', 'backup', 'careers', 'jobs', 'cloud', 'connect', 'crm', 'erp', 'monitor', 'grafana', 'kibana'
      ]
      const q = NAMES.filter((n) => !subs.has(`${n}.${domain}`))
      const found: string[] = []
      const dig = async (): Promise<void> => {
        for (;;) {
          const n = q.shift()
          if (!n) break
          const host = `${n}.${domain}`
          const ips = await dohA(host)
          if (ips.length) {
            found.push(host)
            ipHints.set(host, ips[0])
          }
        }
      }
      await Promise.all(Array.from({ length: 15 }, dig))
      for (const h of found)
        if (isHost(h) && !subs.has(h)) {
          subs.add(h)
          bruteCount++
        }
    }
    sources['dns-brute'] = bruteCount

    // ---- Liveness probe (httprobe-equivalent) + title, with a concurrency pool ----
    subs.add(domain)
    const hostList = Array.from(subs).sort().slice(0, 80)
    const probe = async (host: string): Promise<ReconHost> => {
      for (const scheme of ['https', 'http'] as const) {
        try {
          const r = await net.fetch(`${scheme}://${host}`, { redirect: 'follow', signal: AbortSignal.timeout(7000) })
          let title = ''
          try {
            const body = (await r.text()).slice(0, 5000)
            title = body.match(/<title[^>]*>([^<]{1,180})<\/title>/i)?.[1]?.trim() ?? ''
          } catch {
            /* body unreadable — still alive */
          }
          const ip = ipHints.get(host) ?? (await dohA(host))[0]
          return { host, ip, alive: true, status: r.status, title, scheme }
        } catch {
          /* try next scheme */
        }
      }
      const ip = ipHints.get(host) ?? (await dohA(host))[0]
      return { host, ip, alive: false, status: 0 }
    }
    const hosts: ReconHost[] = []
    const queue = [...hostList]
    const workers = Array.from({ length: 12 }, async () => {
      for (;;) {
        const h = queue.shift()
        if (!h) break
        hosts.push(await probe(h))
      }
    })
    await Promise.all(workers)
    hosts.sort((x, y) => Number(y.alive) - Number(x.alive) || x.host.localeCompare(y.host))

    const ips = Array.from(new Set([...a, ...hosts.map((h) => h.ip).filter((x): x is string => !!x)])).sort()
    return { ok: true, domain, whois, dns: { a, mx, ns, txt }, ips, hosts, emails: Array.from(emails), sources }
  })

  // Forensic full-page capture — screenshot the ENTIRE scrollable page (not just
  // the viewport) via the Chrome DevTools Protocol, for evidence collection.
  ipcMain.handle('browser:captureFullPage', async (_e, webContentsId: number) => {
    const wc = webContents.fromId(webContentsId)
    if (!wc) return { ok: false, error: 'No page is open to capture.' }
    const dbg = wc.debugger
    let attached = false
    try {
      try {
        dbg.attach('1.3')
        attached = true
      } catch {
        /* may already be attached by us — proceed */
      }
      const metrics = (await dbg.sendCommand('Page.getLayoutMetrics')) as {
        cssContentSize?: { width: number; height: number }
        contentSize?: { width: number; height: number }
      }
      const size = metrics.cssContentSize ?? metrics.contentSize ?? { width: 1280, height: 2000 }
      const width = Math.max(1, Math.ceil(size.width))
      // Cap height so a pathologically long page can't blow up memory.
      const height = Math.min(25000, Math.max(1, Math.ceil(size.height)))
      const shot = (await dbg.sendCommand('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 }
      })) as { data: string }
      return { ok: true, dataUrl: `data:image/png;base64,${shot.data}`, width, height }
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) }
    } finally {
      if (attached) {
        try {
          dbg.detach()
        } catch {
          /* best effort */
        }
      }
    }
  })

  // AI geolocation — ask an OpenAI vision model where an evidence image was taken.
  ipcMain.handle('intel:geolocate', async (_e, evidenceId: string): Promise<GeoResult> => {
    const key = getSettings().apiKeys?.openai
    if (!key) throw new Error('Add an OpenAI API key in Settings to use AI geolocation.')
    const r = get('SELECT path FROM evidence WHERE id = ?', [evidenceId]) as { path: string } | undefined
    if (!r) throw new Error('Evidence not found.')
    const buf = readMedia(r.path)
    if (!buf) throw new Error('Image file not found.')
    const ext = (r.path.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
    const dataUri = `data:${mime};base64,${buf.toString('base64')}`
    const instructions =
      'Act as an expert OSINT geolocation analyst (a GeoGuessr world champion). Study the image and infer the most likely real-world location from visual cues only: text/signage and its language & script, license plates, road markings and driving side, utility poles, bollards, architecture, vegetation/climate, terrain, vehicles, and sun position. Give 1–5 ranked candidates, most likely first. ' +
      'Respond with STRICT JSON only, no prose, in this exact shape: ' +
      '{"summary": string, "guesses": [{"place": string, "country": string, "lat": number, "lng": number, "confidence": number, "reasoning": string}]}. ' +
      'confidence is 0-100. lat/lng are approximate decimal degrees for the place (use null if you truly cannot estimate). If the image has no usable geographic cues, return an empty guesses array and say so in summary.'
    const body = {
      model: 'gpt-4o',
      max_tokens: 1000,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are a precise OSINT geolocation assistant. Output only valid JSON.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: instructions },
            { type: 'image_url', image_url: { url: dataUri } }
          ]
        }
      ]
    }
    const res = await net.fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body)
    })
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      if (res.status === 401) throw new Error('OpenAI key rejected (401).')
      if (res.status === 429) throw new Error('OpenAI rate limit / quota exceeded (429).')
      throw new Error(`OpenAI HTTP ${res.status}${t ? `: ${t.slice(0, 200)}` : ''}`)
    }
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] }
    const content = j.choices?.[0]?.message?.content ?? '{}'
    let parsed: { summary?: string; guesses?: unknown[] }
    try {
      parsed = JSON.parse(content)
    } catch {
      parsed = { summary: content, guesses: [] }
    }
    const num = (v: unknown): number | null => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v))
    const guesses = Array.isArray(parsed.guesses)
      ? parsed.guesses.slice(0, 6).map((g) => {
          const o = g as Record<string, unknown>
          return {
            place: String(o.place ?? o.location ?? '').trim(),
            country: o.country ? String(o.country) : undefined,
            lat: num(o.lat),
            lng: num(o.lng),
            confidence: num(o.confidence) ?? undefined,
            reasoning: o.reasoning ? String(o.reasoning) : undefined
          }
        }).filter((g) => g.place)
      : []
    return { guesses, summary: parsed.summary ? String(parsed.summary) : undefined }
  })

  // ===== Mail (mail.tm disposable mailboxes) =====
  ipcMain.handle('mail:create', (_e, localPart?: string) => createMailbox(localPart))
  ipcMain.handle('mail:messages', (_e, token: string, base?: string) => listMessages(token, base))
  ipcMain.handle('mail:message', (_e, token: string, id: string, base?: string) => getMessage(token, id, base))

  // ===== Settings =====
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, s: Partial<AppSettings>) => {
    for (const [key, value] of Object.entries(s)) putSetting(key, value)
    return getSettings()
  })
  ipcMain.handle('settings:pickVault', async () => {
    const win = BrowserWindow.getFocusedWindow()
    const res = await dialog.showOpenDialog(win!, {
      title: 'Select your Obsidian vault folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    putSetting('vaultPath', res.filePaths[0])
    return res.filePaths[0]
  })
}
