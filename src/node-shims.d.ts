// The few Node APIs the worker uses, typed here so `tsc` needs no @types/node install.
declare module 'node:child_process' {
  export type ExecFileError = Error & { code?: number | string; killed?: boolean; signal?: string | null }
  export function execFile(
    file: string,
    args: readonly string[],
    options: { cwd?: string; timeout?: number; maxBuffer?: number; env?: Record<string, string | undefined>; windowsHide?: boolean },
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ): unknown
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export const constants: { O_RDONLY: number; O_NOFOLLOW?: number; O_NONBLOCK?: number }
}

declare module 'node:fs/promises' {
  export interface FileInfo {
    size: number
    ino: number
    dev: number
    isFile(): boolean
    isSymbolicLink(): boolean
  }
  export function lstat(path: string): Promise<FileInfo>
  export function stat(path: string): Promise<FileInfo>
  export function open(path: string, flags: number): Promise<{ stat(): Promise<FileInfo>; readFile(): Promise<Uint8Array>; close(): Promise<void> }>
  export function readFile(path: string): Promise<Uint8Array>
  export function readlink(path: string): Promise<string>
  export function realpath(path: string): Promise<string>
}

declare module 'node:os' {
  export function homedir(): string
  export function cpus(): { model: string; times: { user: number; nice: number; sys: number; idle: number; irq: number } }[]
  export function hostname(): string
  export function totalmem(): number
}

declare const process: {
  platform: string
  env: Record<string, string | undefined>
}
