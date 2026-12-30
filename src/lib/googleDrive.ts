import { parseBackup } from './backup'
import type { TrackerBackup } from '../types'

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
const BACKUP_NAME = 'sor4-survival-tracker-backup.json'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3'

export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? ''

interface TokenResponse {
  access_token?: string
  error?: string
  error_description?: string
}

interface DriveFile {
  id: string
  version: string
  modifiedTime: string
  md5Checksum?: string
}

interface DriveFileList {
  files?: DriveFile[]
}

export interface CloudSnapshot {
  fileId: string
  version: string
  modifiedTime: string
  md5Checksum?: string
  backup: TrackerBackup
}

interface GoogleTokenClient {
  requestAccessToken: (options?: { prompt?: string }) => void
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (options: {
            client_id: string
            scope: string
            callback: (response: TokenResponse) => void
            error_callback?: (error: { type?: string; message?: string }) => void
          }) => GoogleTokenClient
        }
      }
    }
  }
}

let gisScript: Promise<void> | null = null

function loadGoogleIdentityServices(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  if (gisScript) return gisScript

  gisScript = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => (window.google?.accounts?.oauth2 ? resolve() : reject(new Error('Google sign-in did not load.')))
    script.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection and try again.'))
    document.head.appendChild(script)
  }).catch((error) => {
    gisScript = null
    throw error
  })

  return gisScript!
}

/** Preload the sign-in library without requesting account access. */
export function prepareGoogleDriveSignIn(): Promise<void> {
  if (!GOOGLE_CLIENT_ID) return Promise.resolve()
  return loadGoogleIdentityServices()
}

/** Opens Google's consent flow only when the user explicitly connects Drive. */
export async function requestDriveAccessToken(): Promise<string> {
  if (!GOOGLE_CLIENT_ID) throw new Error('Google Drive is not configured for this build.')
  await loadGoogleIdentityServices()
  const initTokenClient = window.google?.accounts?.oauth2?.initTokenClient
  if (!initTokenClient) throw new Error('Google sign-in is unavailable in this browser.')

  return new Promise((resolve, reject) => {
    let settled = false
    const client = initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (settled) return
        settled = true
        if (response.access_token) resolve(response.access_token)
        else reject(new Error(response.error_description ?? response.error ?? 'Google authorization was not completed.'))
      },
      error_callback: (error) => {
        if (settled) return
        settled = true
        reject(new Error(error.message ?? 'Google authorization was closed before it completed.'))
      },
    })
    client.requestAccessToken()
  })
}

async function driveFetch<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (init.body && typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  const response = await fetch(url, { ...init, headers })
  if (response.status === 401) throw new Error('Google Drive authorization expired. Reconnect to continue syncing.')
  if (!response.ok) {
    let detail = ''
    try {
      detail = ((await response.json()) as { error?: { message?: string } }).error?.message ?? ''
    } catch {
      // Use the HTTP status if Google returned no JSON error body.
    }
    throw new Error(`Google Drive ${response.status}${detail ? `: ${detail}` : ''}`)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

async function findBackupFile(token: string): Promise<DriveFile | null> {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name='${BACKUP_NAME}' and 'appDataFolder' in parents and trashed=false`,
    pageSize: '10',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,version,modifiedTime,md5Checksum)',
  })
  const result = await driveFetch<DriveFileList>(`${DRIVE_API}/files?${params}`, token)
  return result.files?.[0] ?? null
}

async function readBackup(token: string, file: DriveFile): Promise<CloudSnapshot> {
  const raw = await driveFetch<unknown>(`${DRIVE_API}/files/${encodeURIComponent(file.id)}?alt=media`, token)
  const backup = parseBackup(raw)
  if (!backup) throw new Error('The Google Drive backup has an unsupported or invalid format.')
  return {
    fileId: file.id,
    version: file.version,
    modifiedTime: file.modifiedTime,
    md5Checksum: file.md5Checksum,
    backup,
  }
}

export async function readDriveSnapshot(token: string): Promise<CloudSnapshot | null> {
  const file = await findBackupFile(token)
  return file ? readBackup(token, file) : null
}

/** False if another device has uploaded since `snapshot` was read. */
export async function isSnapshotCurrent(token: string, snapshot: CloudSnapshot): Promise<boolean> {
  const file = await findBackupFile(token)
  return file?.id === snapshot.fileId && file.md5Checksum === snapshot.md5Checksum
}

async function uploadContent(token: string, fileId: string, backup: TrackerBackup): Promise<DriveFile> {
  return driveFetch<DriveFile>(
    `${DRIVE_UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,version,modifiedTime`,
    token,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backup),
    },
  )
}

export async function createDriveSnapshot(token: string, backup: TrackerBackup): Promise<CloudSnapshot> {
  const created = await driveFetch<DriveFile>(
    `${DRIVE_API}/files?fields=id,version,modifiedTime`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        name: BACKUP_NAME,
        mimeType: 'application/json',
        parents: ['appDataFolder'],
      }),
    },
  )
  const saved = await uploadContent(token, created.id, backup)
  return { fileId: saved.id, version: saved.version, modifiedTime: saved.modifiedTime, backup }
}

export async function updateDriveSnapshot(
  token: string,
  fileId: string,
  backup: TrackerBackup,
): Promise<CloudSnapshot> {
  const saved = await uploadContent(token, fileId, backup)
  return { fileId: saved.id, version: saved.version, modifiedTime: saved.modifiedTime, backup }
}
