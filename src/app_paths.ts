import fs from "node:fs";
import path from "node:path";

export interface AppPaths {
  root: string;
  config: string;
  calendarsConfig: string;
  instrumentsConfig: string;
  providersConfig: string;
  data: string;
  logs: string;
  backups: string;
  exports: string;
  database: string;
  credentials: string;
  secretsStore: string;
  secretsKey: string;
  cache: string;
  imports: string;
  history: string;
  runtime: string;
  researchConfig: string;
  riskSettings: string;
  dotenv: string;
  credentialsEnv: string;
  mcxHolidays2026: string;
  nseHolidays2026: string;
  applicationLog: string;
  marketDataLog: string;
  supervisorLog: string;
  errorsLog: string;
  terminalLog: string;
  pidFile: string;
}

export interface DirectoryInitResult {
  ok: boolean;
  root: string;
  created: string[];
  existing: string[];
  writable: boolean;
  errors: string[];
}

function isNonBooleanEnvPath(raw: string | undefined): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "true" || lower === "false") return null;
  return trimmed;
}

export function isPathInsideWorkspace(rootDir: string, candidatePath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(resolvedRoot, candidatePath);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

export function resolveWorkspacePath(
  rootDir: string,
  targetPath: string,
  allowExternal = process.env.BNF_ALLOW_EXTERNAL_PATHS === "1"
): string {
  if (!targetPath || typeof targetPath !== "string" || targetPath.includes("\0")) {
    throw new Error("Invalid workspace path.");
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolved = path.resolve(resolvedRoot, targetPath);
  if (!allowExternal && resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Path escapes project workspace: ${targetPath}`);
  }
  return resolved;
}

export function detectProjectRoot(startDir = process.cwd()): string {
  let cursor = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    const pkg = path.join(cursor, "package.json");
    const serverTs = path.join(cursor, "server.ts");
    if (fs.existsSync(pkg) && fs.existsSync(serverTs)) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return path.resolve(startDir);
}

function isValidSqliteTargetPath(root: string, rawPath: string | null): string | null {
  if (!rawPath) return null;
  if (rawPath === ":memory:") return rawPath;
  if (/\.(ts|tsx|js|mjs|cjs|json|md|html)$/i.test(rawPath)) {
    return null;
  }
  const resolved = resolveWorkspacePath(root, rawPath, true);
  if (fs.existsSync(resolved)) {
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) return null;
      if (stat.size >= 16) {
        const fd = fs.openSync(resolved, "r");
        try {
          const buf = Buffer.alloc(16);
          fs.readSync(fd, buf, 0, 16, 0);
          if (!buf.toString("utf-8").startsWith("SQLite format 3")) {
            return null;
          }
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch {
      return null;
    }
  }
  return resolved;
}

function isSafeConfigJsonOverride(rawPath: string | null): string | null {
  if (!rawPath) return null;
  const base = path.basename(rawPath).toLowerCase();
  if (
    base === "tsconfig.json" ||
    base === "package.json" ||
    base === "package-lock.json" ||
    base === "metadata.json" ||
    base === "firebase-applet-config.json" ||
    base === "firebase-blueprint.json" ||
    /\.(ts|tsx|js|mjs|cjs|md|html)$/i.test(base)
  ) {
    return null;
  }
  return rawPath;
}

export function resolveAppPaths(
  customRoot?: string,
  env: NodeJS.ProcessEnv = process.env
): AppPaths {
  const root = customRoot ? path.resolve(customRoot) : detectProjectRoot();
  const allowExternal = env.BNF_ALLOW_EXTERNAL_PATHS === "1";

  const config = path.join(root, "config");
  const calendarsConfig = path.join(config, "calendars");
  const instrumentsConfig = path.join(config, "instruments");
  const providersConfig = path.join(config, "providers");
  const data = path.join(root, "data");
  const logs = path.join(root, "logs");
  const backups = path.join(data, "backups");
  const exportsDir = path.join(root, "exports");
  const cache = path.join(data, "cache");
  const imports = path.join(data, "imports");
  const history = path.join(data, "history");
  const runtime = path.join(data, "runtime");

  const envDb = isNonBooleanEnvPath(env.BNF_DB_PATH);
  const envCfg = isSafeConfigJsonOverride(isNonBooleanEnvPath(env.BNF_CONFIG));
  const envRisk = isSafeConfigJsonOverride(isNonBooleanEnvPath(env.BNF_RISK_SETTINGS));
  const envMcxHolidays = isSafeConfigJsonOverride(isNonBooleanEnvPath(env.BNF_MCX_HOLIDAYS_FILE));

  const database = isValidSqliteTargetPath(root, envDb) || path.join(data, "bnf_research.sqlite");
  const researchConfig = envCfg
    ? resolveWorkspacePath(root, envCfg, allowExternal || path.isAbsolute(envCfg))
    : path.join(config, "research.json");
  const riskSettings = envRisk
    ? resolveWorkspacePath(root, envRisk, allowExternal || path.isAbsolute(envRisk))
    : path.join(data, "risk_settings.json");
  const mcxHolidays2026 = envMcxHolidays
    ? resolveWorkspacePath(root, envMcxHolidays, allowExternal || path.isAbsolute(envMcxHolidays))
    : path.join(config, "mcx_holidays_2026.json");

  return {
    root,
    config,
    calendarsConfig,
    instrumentsConfig,
    providersConfig,
    data,
    logs,
    backups,
    exports: exportsDir,
    database,
    credentials: path.join(data, "secrets.enc.json"),
    secretsStore: path.join(data, "secrets.enc.json"),
    secretsKey: path.join(data, ".secrets.key"),
    cache,
    imports,
    history,
    runtime,
    researchConfig,
    riskSettings,
    dotenv: path.join(root, ".env"),
    credentialsEnv: path.join(root, "credentials.env"),
    mcxHolidays2026,
    nseHolidays2026: path.join(config, "nse_fo_holidays_2026.json"),
    applicationLog: path.join(logs, "application.log"),
    marketDataLog: path.join(logs, "market_data.log"),
    supervisorLog: path.join(logs, "supervisor.log"),
    errorsLog: path.join(logs, "errors.log"),
    terminalLog: path.join(logs, "bnf_terminal.log"),
    pidFile: path.join(runtime, "bnf.pid"),
  };
}

export function ensureAppDirectories(paths: AppPaths = resolveAppPaths()): DirectoryInitResult {
  const dirs = [
    paths.config,
    paths.calendarsConfig,
    paths.instrumentsConfig,
    paths.providersConfig,
    paths.data,
    paths.backups,
    paths.history,
    paths.imports,
    paths.cache,
    paths.runtime,
    paths.logs,
    paths.exports,
  ];
  const created: string[] = [];
  const existing: string[] = [];
  const errors: string[] = [];

  for (const dir of dirs) {
    try {
      if (fs.existsSync(dir)) {
        existing.push(dir);
      } else {
        fs.mkdirSync(dir, { recursive: true });
        created.push(dir);
      }
      fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      errors.push(`${dir}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    ok: errors.length === 0,
    root: paths.root,
    created,
    existing,
    writable: errors.length === 0,
    errors,
  };
}

export const appPaths = resolveAppPaths();
