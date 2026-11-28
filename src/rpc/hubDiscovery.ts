import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface HubEndpoint {
  port: number;
  csrfToken: string;
  host: string;
  source: 'exports' | 'process' | 'wsl-host' | 'daemon-file';
  pid?: number;
  httpsPort?: number;
}

export interface HubDiscoveryDeps {
  extensionExports?: { port?: number; csrfToken?: string } | null;
  getExtension?: (extensionId: string) => { exports?: { port?: number; csrfToken?: string } } | undefined;
  workspacePaths?: string[];
  execFileAsync?: (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  procVersionText?: string;
  resolvConfText?: string;
  readFile?: (path: string, encoding: string) => Promise<string>;
  readdir?: (path: string) => Promise<string[]>;
  stat?: (path: string) => Promise<{ isFile(): boolean }>;
  antigravityRoot?: string;
  homeDir?: string;
}

interface ProcessMatch {
  port: number;
  csrfToken: string;
  score: number; // 3: matching workspace, 2: bare hub, 1: other workspace
  pid?: number;
}

function normalizePath(p: string): string {
  let s = p.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/');
  while (s.endsWith('/') && s.length > 1) {
    s = s.slice(0, -1);
  }
  return s.toLowerCase();
}

function isPathMatch(targetPath: string, workspacePaths: string[]): boolean {
  if (workspacePaths.length === 0) {
    return false;
  }
  const normTarget = normalizePath(targetPath);
  for (const ws of workspacePaths) {
    const normWs = normalizePath(ws);
    if (normTarget === normWs || normTarget.startsWith(normWs + '/') || normWs.startsWith(normTarget + '/')) {
      return true;
    }
  }
  return false;
}

function extractCommandLineCandidate(cmd: string, workspacePaths: string[], pid?: number): ProcessMatch | null {
  if (!/(?:agy|language_server)/i.test(cmd)) {
    return null;
  }

  // Check app_data_dir if present
  const appDataMatch = cmd.match(/(?:--app[-_]data[-_]dir)[=\s]+["']?([^\s"']+)["']?/i);
  if (appDataMatch) {
    const dirVal = appDataMatch[1].toLowerCase();
    if (dirVal !== 'antigravity') {
      return null; // Ignore vanilla Codeium or other app data dirs
    }
  } else if (/language_server/i.test(cmd) && !/antigravity/i.test(cmd) && !/agy/i.test(cmd)) {
    return null;
  }

  // Extract port: --hub-port or --extension_server_port
  const portMatch = cmd.match(/(?:--hub[-_]port|--extension[-_]server[-_]port)[=\s]+["']?(\d+)["']?/i);
  if (!portMatch) {
    return null;
  }
  const port = parseInt(portMatch[1], 10);
  if (Number.isNaN(port) || port <= 0 || port > 65535) {
    return null;
  }

  // Extract csrf_token: --csrf_token or --csrf-token
  const csrfMatch = cmd.match(/(?:--csrf[-_]token)[=\s]+["']?([^\s"']+)["']?/i);
  if (!csrfMatch || csrfMatch[1].trim() === '') {
    return null;
  }
  const csrfToken = csrfMatch[1].trim();

  // Extract add-dir / workspace_id
  const addDirMatch = cmd.match(/(?:--add[-_]dir)[=\s]+(?:"([^"]+)"|'([^']+)'|([^\s]+))/i);
  const wsIdMatch = cmd.match(/(?:--workspace[-_]id)[=\s]+(?:"([^"]+)"|'([^']+)'|([^\s]+))/i);
  const rawPath = addDirMatch
    ? addDirMatch[1] ?? addDirMatch[2] ?? addDirMatch[3]
    : wsIdMatch
      ? wsIdMatch[1] ?? wsIdMatch[2] ?? wsIdMatch[3]
      : null;

  let score = 2; // Bare background hub by default
  if (rawPath) {
    if (isPathMatch(rawPath, workspacePaths)) {
      score = 3; // Highest priority: matches open workspace
    } else {
      score = 1; // Explicit other workspace
    }
  }

  return { port, csrfToken, score, ...(pid !== undefined ? { pid } : {}) };
}

/**
 * Parses process listing stdout (Linux/macOS `ps` or Windows `Get-CimInstance` JSON)
 * and returns ranked Antigravity HubEndpoints, deduplicated by `host:port`.
 */
export function parseProcessCandidates(stdout: string, workspacePaths: string[] = []): HubEndpoint[] {
  if (!stdout || typeof stdout !== 'string') {
    return [];
  }

  const trimmed = stdout.trim();
  const commandLines: Array<{ cmd: string; pid?: number }> = [];

  // Try parsing Windows PowerShell JSON output
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && typeof item === 'object') {
          const cmd = item.CommandLine ?? item.commandLine ?? item.CommandLine_ ?? item.cmd;
          if (typeof cmd === 'string' && cmd.trim() !== '') {
            commandLines.push({ cmd: cmd.trim(), pid: typeof item.ProcessId === 'number' ? item.ProcessId : undefined });
          }
        }
      }
    } catch {
      // If full JSON parse failed, split into lines and parse individual JSON objects
      const lines = stdout.split(/\r?\n/);
      for (const line of lines) {
        const l = line.trim();
        if (l.startsWith('{') && l.endsWith('}')) {
          try {
            const item = JSON.parse(l);
            const cmd = item.CommandLine ?? item.commandLine;
            if (typeof cmd === 'string' && cmd.trim() !== '') {
              commandLines.push({ cmd: cmd.trim(), pid: typeof item.ProcessId === 'number' ? item.ProcessId : undefined });
            }
          } catch {
            commandLines.push({ cmd: l });
          }
        } else if (l !== '') {
          const leadingPid = /^\s*(\d+)\s/.exec(l);
          commandLines.push({ cmd: l, pid: leadingPid ? Number(leadingPid[1]) : undefined });
        }
      }
    }
  }

  // If not JSON or no JSON command lines found, treat as standard text lines (e.g. ps)
  if (commandLines.length === 0) {
    const lines = stdout.split(/\r?\n/);
    for (const line of lines) {
      const l = line.trim();
      if (l !== '') {
        const leadingPid = /^\s*(\d+)\s/.exec(l);
        commandLines.push({ cmd: l, pid: leadingPid ? Number(leadingPid[1]) : undefined });
      }
    }
  }

  const matches: ProcessMatch[] = [];
  for (const { cmd, pid } of commandLines) {
    const match = extractCommandLineCandidate(cmd, workspacePaths, pid);
    if (match) {
      matches.push(match);
    }
  }

  // Sort descending by score (matching workspace > bare hub > other workspace)
  matches.sort((a, b) => b.score - a.score);

  // Deduplicate by host:port (keeping highest score)
  const seenPorts = new Set<number>();
  const endpoints: HubEndpoint[] = [];

  for (const m of matches) {
    if (!seenPorts.has(m.port)) {
      seenPorts.add(m.port);
      endpoints.push({
        port: m.port,
        csrfToken: m.csrfToken,
        host: '127.0.0.1',
        source: 'process',
        ...(m.pid !== undefined ? { pid: m.pid } : {}),
      });
    }
  }

  return endpoints;
}

/**
 * Discovers available `agy --hub` Connect-RPC endpoints across:
 * 1. `google.google-antigravity` extension exports ({ port, csrfToken })
 * 2. Platform process scanner (ps on POSIX, Get-CimInstance on win32)
 * 3. WSL /etc/resolv.conf nameserver fallback candidate when running under WSL
 */
export async function discoverHubEndpoints(deps: HubDiscoveryDeps = {}): Promise<HubEndpoint[]> {
  const endpoints: HubEndpoint[] = [];

  function addEndpoint(ep: HubEndpoint): void {
    const key = `${ep.host}:${ep.port}`;
    const existing = endpoints.find((e) => `${e.host}:${e.port}` === key);
    if (existing) {
      // Later sources can supply the pid the first source lacked (exports carries none).
      if (existing.pid == null && ep.pid != null) {
        existing.pid = ep.pid;
      }
      return;
    }
    endpoints.push(ep);
  }

  // 1. Check extension exports
  let rawExports: { port?: number; csrfToken?: string } | null | undefined = deps.extensionExports;
  if (!rawExports && deps.getExtension) {
    try {
      rawExports = deps.getExtension('google.google-antigravity')?.exports;
    } catch {
      // Safe fallback
    }
  }

  if (
    rawExports &&
    typeof rawExports.port === 'number' &&
    rawExports.port > 0 &&
    rawExports.port <= 65535 &&
    typeof rawExports.csrfToken === 'string' &&
    rawExports.csrfToken.trim() !== ''
  ) {
    addEndpoint({
      port: rawExports.port,
      csrfToken: rawExports.csrfToken.trim(),
      host: '127.0.0.1',
      source: 'exports',
    });
  }

  // 2. Daemon hub_<port>.json files (authoritative: carries pid/httpsPort, wins dedup over process scan)
  const daemonEndpoints = await discoverDaemonHubEndpoints(deps);
  for (const ep of daemonEndpoints) {
    addEndpoint(ep);
  }

  // 3. Platform process scanner
  const platform = deps.platform ?? process.platform;
  const runner = deps.execFileAsync ?? (execFileAsync as (file: string, args: string[]) => Promise<{ stdout: string; stderr: string }>);
  const workspacePaths = deps.workspacePaths ?? [];

  try {
    let stdout = '';
    if (platform === 'win32') {
      const res = await runner('powershell.exe', [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress',
      ]);
      stdout = res.stdout;
    } else {
      const res = await runner('ps', ['-A', '-ww', '-o', 'pid,ppid,args']);
      stdout = res.stdout;
    }

    const procCandidates = parseProcessCandidates(stdout, workspacePaths);
    for (const cand of procCandidates) {
      addEndpoint(cand);
    }
  } catch {
    // Process scanning failed or command unavailable, proceed with existing endpoints
  }

  // 4. WSL detection & /etc/resolv.conf nameserver fallback
  const isWsl =
    Boolean(deps.env?.WSL_DISTRO_NAME ?? process.env.WSL_DISTRO_NAME) ||
    Boolean(deps.resolvConfText) ||
    Boolean(deps.procVersionText && /microsoft|wsl/i.test(deps.procVersionText));

  let resolvText = deps.resolvConfText;
  if (isWsl && !resolvText) {
    try {
      if (deps.readFile) {
        resolvText = await deps.readFile('/etc/resolv.conf', 'utf8');
      } else {
        resolvText = await fs.readFile('/etc/resolv.conf', 'utf8');
      }
    } catch {
      // /etc/resolv.conf not readable
    }
  }

  if (isWsl && resolvText) {
    const match = resolvText.match(/^\s*nameserver\s+([0-9a-fA-F.:]+)/m);
    const nameserverIp = match ? match[1].trim() : null;
    if (nameserverIp && nameserverIp !== '127.0.0.1') {
      // Append WSL host candidate for any loopback candidate discovered
      const localEndpoints = [...endpoints];
      for (const ep of localEndpoints) {
        if (ep.host === '127.0.0.1') {
          addEndpoint({
            port: ep.port,
            csrfToken: ep.csrfToken,
            host: nameserverIp,
            source: 'wsl-host',
          });
        }
      }
    }
  }

  return endpoints;
}

function daemonHubDirs(deps: HubDiscoveryDeps): string[] {
  const home = deps.homeDir ?? homedir();
  const roots =
    deps.antigravityRoot !== undefined && deps.antigravityRoot !== ''
      ? [deps.antigravityRoot, path.join(home, '.gemini/antigravity'), path.join(home, '.gemini')]
      : [path.join(home, '.gemini/antigravity'), path.join(home, '.gemini')];
  return roots.map((r) => path.join(r, 'daemon'));
}

async function discoverDaemonHubEndpoints(deps: HubDiscoveryDeps): Promise<HubEndpoint[]> {
  const readdir = deps.readdir ?? ((p: string) => fs.readdir(p));
  const stat = deps.stat ?? ((p: string) => fs.stat(p));
  const readFile = deps.readFile ?? ((p: string, enc: string) => fs.readFile(p, enc as 'utf8'));
  const endpoints: HubEndpoint[] = [];

  for (const dir of daemonHubDirs(deps)) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      const match = entry.match(/^hub_(\d+)\.json$/);
      if (!match) continue;
      const filePort = parseInt(match[1], 10);
      if (Number.isNaN(filePort) || filePort <= 0 || filePort > 65535) continue;

      const filePath = path.join(dir, entry);
      try {
        const st = await stat(filePath);
        if (!st.isFile()) continue;
        const text = await readFile(filePath, 'utf8');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const csrfToken = typeof parsed.csrfToken === 'string' && parsed.csrfToken.trim() !== '' ? parsed.csrfToken.trim() : '';
        if (!csrfToken) continue;
        const httpsPort = typeof parsed.httpsPort === 'number' ? parsed.httpsPort : undefined;
        const pid = typeof parsed.pid === 'number' ? parsed.pid : undefined;
        const httpPort = typeof parsed.httpPort === 'number' ? parsed.httpPort : filePort;
        endpoints.push({
          port: httpPort,
          csrfToken,
          host: '127.0.0.1',
          source: 'daemon-file',
          pid,
          httpsPort,
        });
      } catch {
        // Invalid JSON, missing csrfToken, or unreadable file: skip
      }
    }
  }
  return endpoints;
}
