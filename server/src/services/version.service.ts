import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SystemVersionInfo } from '@shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface BuildInfoFile {
  version?: string;
  commit?: string;
  shortCommit?: string;
  branch?: string;
  builtAt?: string | null;
}

const PROCESS_STARTED_AT_MS = Date.now();
const PROCESS_STARTED_AT_ISO = new Date(PROCESS_STARTED_AT_MS).toISOString();

let cachedStaticInfo: {
  name: string;
  version: string;
  commit: string;
  shortCommit: string;
  branch: string;
  builtAt: string | null;
} | null = null;

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function tryGit(command: string): string | null {
  try {
    const out = execSync(command, {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    })
      .toString('utf8')
      .trim();
    return out || null;
  } catch {
    return null;
  }
}

function loadStaticVersionInfo() {
  if (cachedStaticInfo) return cachedStaticInfo;

  const pkgCandidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(__dirname, '../../../package.json'),
    path.resolve(__dirname, '../../package.json'),
  ];
  let name = 'aurum-financas';
  let pkgVersion = '1.0.0';
  for (const candidate of pkgCandidates) {
    const pkg = readJsonFile<{ name?: string; version?: string }>(candidate);
    if (pkg) {
      if (pkg.name) name = pkg.name;
      if (pkg.version) pkgVersion = pkg.version;
      break;
    }
  }

  const buildInfoCandidates = [
    path.resolve(__dirname, 'build-info.json'),
    path.resolve(__dirname, '../build-info.json'),
    path.resolve(process.cwd(), 'dist', 'server', 'build-info.json'),
  ];
  let buildInfo: BuildInfoFile | null = null;
  for (const candidate of buildInfoCandidates) {
    const parsed = readJsonFile<BuildInfoFile>(candidate);
    if (parsed) {
      buildInfo = parsed;
      break;
    }
  }

  const envCommit =
    process.env.APP_COMMIT?.trim() ||
    process.env.GIT_COMMIT?.trim() ||
    process.env.GITHUB_SHA?.trim() ||
    '';
  const envBranch =
    process.env.GIT_BRANCH?.trim() ||
    process.env.GITHUB_REF_NAME?.trim() ||
    '';

  const resolvedCommit =
    (envCommit && envCommit !== 'unknown' ? envCommit : null) ||
    (buildInfo?.commit && buildInfo.commit !== 'unknown'
      ? buildInfo.commit
      : null) ||
    tryGit('git rev-parse HEAD') ||
    'unknown';

  const resolvedShortCommit =
    resolvedCommit !== 'unknown'
      ? resolvedCommit.slice(0, 7)
      : buildInfo?.shortCommit || 'unknown';

  const resolvedBranch =
    (envBranch && envBranch !== 'unknown' ? envBranch : null) ||
    (buildInfo?.branch && buildInfo.branch !== 'unknown'
      ? buildInfo.branch
      : null) ||
    tryGit('git rev-parse --abbrev-ref HEAD') ||
    'unknown';

  cachedStaticInfo = {
    name,
    version: process.env.APP_VERSION?.trim() || buildInfo?.version || pkgVersion,
    commit: resolvedCommit,
    shortCommit: resolvedShortCommit,
    branch: resolvedBranch,
    builtAt: buildInfo?.builtAt ?? null,
  };

  return cachedStaticInfo;
}

export function getSystemVersionInfo(environment: string): SystemVersionInfo {
  const base = loadStaticVersionInfo();
  return {
    ...base,
    startedAt: PROCESS_STARTED_AT_ISO,
    uptimeSeconds: Math.max(
      0,
      Math.floor((Date.now() - PROCESS_STARTED_AT_MS) / 1000)
    ),
    nodeVersion: process.version,
    environment,
  };
}
