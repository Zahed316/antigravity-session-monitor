/**
 * Production wiring for the credential vault and its keyring verifier.
 * Extracted from src/extension.ts so the production dep shape is testable
 * under plain node:test (branch-review C1: the vault was constructed without
 * execFileAsync/which/readIdeState, leaving capture, switching, and keyring
 * diagnostics dead in production).
 */
import fs from 'node:fs';

import {
  KEYRING_SERVICE,
  extractEmailFromIdeState,
  keyringPayloadFor,
  type SecretStorageAdapter,
  type TokenVaultDeps,
  type VaultCredentialRecord,
  type VaultExecFileAsync,
  type VaultIdeState,
  type VaultReadIdeState,
  type VaultWhich,
} from './tokenVaultService.ts';
import { readStandaloneIdeAuthState } from './ideStateService.ts';

/**
 * Resolves a command to an absolute PATH location, or null when absent.
 * PATH-aware, array args only — no shell string interpolation, ever.
 */
export async function resolveCommandPath(
  cmd: string,
  platform: NodeJS.Platform,
  execFileAsync: VaultExecFileAsync,
): Promise<string | null> {
  try {
    if (platform === 'win32') {
      // `where` is a real executable; it prints absolute paths, one per line.
      const { stdout } = await execFileAsync('where', [cmd]);
      const first = stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
      return first ?? null;
    }
    // POSIX `command -v` is a shell builtin: run it with the command passed
    // as a positional parameter so the shell script stays fixed and secret-free.
    const { stdout } = await execFileAsync('sh', ['-c', 'command -v "$1"', 'sh', cmd]);
    const resolved = stdout.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
    return resolved.startsWith('/') ? resolved : null;
  } catch {
    return null;
  }
}

export interface CreateTokenVaultDepsParams {
  secrets: SecretStorageAdapter;
  platform: NodeJS.Platform;
  execFileAsync: VaultExecFileAsync;
  /** True only on the Antigravity standalone IDE host. */
  isStandaloneIde: boolean;
  /** Standalone IDE `state.vscdb` path; null when not resolvable. */
  standaloneStateDbPath: string | null;
  /** Optional fallback `state.vscdb` path for non-standalone hosts (e.g. VS Code). */
  fallbackStateDbPath?: string | null;
  now?: () => number;
}

const WIN32_CREDMAN_READ_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$target = $env:GW_VAULT_TARGET',
  "if (-not $target) { throw 'GW_VAULT_TARGET not set' }",
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public class GwCredManRead {',
  '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
  '  public struct CREDENTIAL {',
  '    public uint Flags; public uint Type; public string TargetName; public string Comment;',
  '    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;',
  '    public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist;',
  '    public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;',
  '  }',
  '  [DllImport("Advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]',
  '  public static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);',
  '  [DllImport("Advapi32.dll", EntryPoint = "CredFree", SetLastError = true)]',
  '  public static extern void CredFree(IntPtr cred);',
  '}',
  '"@',
  '$ptr = [IntPtr]::Zero',
  'if (-not [GwCredManRead]::CredRead($target, 1, 0, [ref]$ptr)) { exit 1 }',
  'try {',
  '  $cred = [System.Runtime.InteropServices.Marshal]::PtrToStructure($ptr, [type][GwCredManRead+CREDENTIAL])',
  '  if ($cred.CredentialBlobSize -eq 0 -or $cred.CredentialBlob -eq [IntPtr]::Zero) { exit 0 }',
  '  $bytes = New-Object byte[] $cred.CredentialBlobSize',
  '  [System.Runtime.InteropServices.Marshal]::Copy($cred.CredentialBlob, $bytes, 0, [int]$cred.CredentialBlobSize)',
  '  $secret = [System.Text.Encoding]::Unicode.GetString($bytes)',
  '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '  [Console]::Out.Write($secret)',
  '} finally {',
  '  [GwCredManRead]::CredFree($ptr)',
  '}',
].join('\n');

/**
 * Parses a raw OS keyring secret into a `VaultIdeState`. Structured JSON with
 * `token.access_token` (or `access_token` / `oauthToken`) maps all available
 * token fields; any other non-empty string is treated as a raw `oauthToken`.
 */
export function parseKeyringSecretToIdeState(raw: string): VaultIdeState | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const tokenObj =
        obj.token && typeof obj.token === 'object' && !Array.isArray(obj.token)
          ? (obj.token as Record<string, unknown>)
          : null;
      const accessToken =
        (typeof tokenObj?.access_token === 'string' && tokenObj.access_token) ||
        (typeof obj.access_token === 'string' && obj.access_token) ||
        (typeof obj.oauthToken === 'string' && obj.oauthToken) ||
        undefined;
      if (accessToken) {
        const refreshToken =
          (typeof tokenObj?.refresh_token === 'string' && tokenObj.refresh_token) ||
          (typeof obj.refresh_token === 'string' && obj.refresh_token) ||
          (typeof obj.refreshToken === 'string' && obj.refreshToken) ||
          undefined;
        const expiryRaw =
          tokenObj?.expiry ?? tokenObj?.expiry_seconds ?? obj.expiry ?? obj.expirySeconds;
        const expirySeconds =
          typeof expiryRaw === 'number' && Number.isFinite(expiryRaw) ? expiryRaw : undefined;
        const idToken =
          (typeof obj.id_token === 'string' && obj.id_token) ||
          (typeof tokenObj?.id_token === 'string' && tokenObj.id_token) ||
          (typeof obj.idToken === 'string' && obj.idToken) ||
          undefined;
        return {
          oauthToken: accessToken,
          ...(refreshToken ? { refreshToken } : {}),
          ...(expirySeconds !== undefined ? { expirySeconds } : {}),
          ...(idToken ? { idToken } : {}),
        };
      }
    }
  } catch {
    // Not JSON; fall through to raw token.
  }
  return { oauthToken: raw };
}

/**
 * Builds the full TokenVaultService deps the way extension.ts must: a real
 * PATH-aware `which`, `readIdeState` when the standalone IDE's `state.vscdb`
 * exists, and `readFallbackIdeState` (OS keyring -> fallback `state.vscdb`)
 * so plain VS Code hosts can still capture verifiable credentials without
 * claiming `standaloneDbSupported`.
 */
export function createTokenVaultDeps(params: CreateTokenVaultDepsParams): TokenVaultDeps {
  const whichCache = new Map<string, Promise<string | null>>();
  const which: VaultWhich = (cmd) => {
    let cached = whichCache.get(cmd);
    if (!cached) {
      cached = resolveCommandPath(cmd, params.platform, params.execFileAsync);
      whichCache.set(cmd, cached);
    }
    return cached;
  };
  let readIdeState: VaultReadIdeState | null = null;
  if (params.isStandaloneIde && params.standaloneStateDbPath && fs.existsSync(params.standaloneStateDbPath)) {
    const stateDbPath = params.standaloneStateDbPath;
    readIdeState = () => readStandaloneIdeAuthState(stateDbPath);
  }
  const readFallbackIdeState: VaultReadIdeState = async (email?: string) => {
    let keyringState: VaultIdeState | null = null;
    if (email) {
      const raw = await readKeyringEntry(params.platform, params.execFileAsync, email);
      if (raw !== null) {
        const parsed = parseKeyringSecretToIdeState(raw);
        if (parsed && extractEmailFromIdeState(parsed)) {
          return parsed;
        }
        keyringState = parsed;
      }
    }
    if (params.fallbackStateDbPath && fs.existsSync(params.fallbackStateDbPath)) {
      const dbState = await readStandaloneIdeAuthState(params.fallbackStateDbPath);
      if (dbState) {
        const dbEmail = extractEmailFromIdeState(dbState);
        if (email && dbEmail && dbEmail !== email.trim().toLowerCase()) {
          return null;
        }
        return keyringState?.oauthToken && !dbState.oauthToken
          ? { ...dbState, oauthToken: keyringState.oauthToken }
          : dbState;
      }
    }
    return null;
  };
  return {
    secrets: params.secrets,
    platform: params.platform,
    execFileAsync: params.execFileAsync,
    which,
    ...(readIdeState ? { readIdeState } : {}),
    readFallbackIdeState,
    ...(params.now ? { now: params.now } : {}),
  };
}

/**
 * Re-reads the OS keyring entry for the service/account pair. Returns the
 * secret with the reader's single trailing newline stripped (macOS `security`,
 * Linux `secret-tool`, and Windows CredMan PowerShell output), or null when
 * unreadable.
 */
export async function readKeyringEntry(
  platform: NodeJS.Platform,
  execFileAsync: VaultExecFileAsync,
  userName: string,
): Promise<string | null> {
  try {
    if (platform === 'darwin') {
      const { stdout } = await execFileAsync('security', [
        'find-generic-password', '-s', KEYRING_SERVICE, '-a', userName, '-w',
      ]);
      return stdout.replace(/\n$/, '');
    }
    if (platform === 'linux') {
      const { stdout } = await execFileAsync('secret-tool', [
        'lookup', 'service', KEYRING_SERVICE, 'account', userName,
      ]);
      return stdout.replace(/\n$/, '');
    }
    if (platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', '-'],
        {
          env: { GW_VAULT_TARGET: KEYRING_SERVICE, GW_VAULT_USER: userName },
          input: WIN32_CREDMAN_READ_SCRIPT,
        },
      );
      return stdout.replace(/\r?\n$/, '');
    }
  } catch {
    return null;
  }
  return null;
}

export interface CreateKeyringVerifierParams {
  platform: NodeJS.Platform;
  execFileAsync: VaultExecFileAsync;
  getCredential(email: string): Promise<{ record: VaultCredentialRecord | null }>;
  getTargetEmail(): string | null;
}

/**
 * Builds the AccountSwitcher `verifyKeyringSync` dep: the re-read keyring
 * secret must byte-match the exact payload that was written (keyringPayloadFor
 * of the vault record). A stale or differently-encoded entry never verifies —
 * only a trailing newline is stripped, which is what the reader tools add.
 */
export function createKeyringVerifier(params: CreateKeyringVerifierParams): () => Promise<boolean> {
  return async () => {
    const target = params.getTargetEmail();
    if (!target) {
      return false;
    }
    let record: VaultCredentialRecord | null = null;
    try {
      ({ record } = await params.getCredential(target));
    } catch {
      return false;
    }
    if (!record) {
      return false;
    }
    const expected = keyringPayloadFor(record);
    if (!expected) {
      return false;
    }
    const actual = await readKeyringEntry(params.platform, params.execFileAsync, record.userName);
    return actual !== null && actual === expected;
  };
}
