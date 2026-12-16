import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { loadCredentials } from "./credentials.js";
import type { Credentials } from "./credentials.js";
import type { HostGroup } from "./hostInfo.js";

interface GatewayConfig {
  host: string;
  port: number;
  username: string;
  password: string;
}

interface KerberosConfig {
  password: string;
}

interface HostConfig {
  allowedHosts: string[];
}

interface ServerInfo {
  [key: string]: unknown;
}

export interface ResolvedCredentials extends Credentials {
  source: "keychain" | "config.json" | "none";
}

export interface Config {
  credentials: ResolvedCredentials;
  gateway: GatewayConfig;
  kerberos: KerberosConfig;
  hosts: HostConfig;
  serverInfo: ServerInfo;
  hostGroups: Record<string, HostGroup>;
  commandTimeoutSec?: number;
}

let configFilePath: string | undefined;

export function setConfigPath(path: string): void {
  configFilePath = path;
}

function resolveConfigPath(): string {
  const configPath = configFilePath || process.env.CONFIG_FILE;
  if (!configPath) {
    console.error("설정 파일 경로가 지정되지 않았습니다. --config 옵션 또는 CONFIG_FILE 환경변수를 사용하세요.");
    process.exit(1);
  }
  return configPath;
}

function loadConfigFile(): Record<string, unknown> {
  const configPath = resolveConfigPath();
  try {
    const content = readFileSync(configPath, "utf-8");
    return JSON.parse(content);
  } catch (err) {
    console.error(`설정 파일 읽기 실패 (${configPath}):`, err);
    process.exit(1);
  }
}

/** gatewayConnection 을 파싱한다. 아이디는 Keychain 에 저장하면 생략된다 */
export function parseGatewayConnection(connection: string): { username: string; host: string; port: number } {
  if (!connection) {
    throw new Error("gatewayConnection이 설정되지 않았습니다.");
  }

  const match = /^(?:([^@\s]+)@)?([^:@\s]+)(?::(\d+))?$/.exec(connection);
  if (!match) {
    throw new Error(
      `잘못된 gatewayConnection 형식: ${connection} (올바른 형식: host:port 또는 user@host:port)`
    );
  }

  return {
    username: match[1] ?? "",
    host: match[2],
    port: Number.parseInt(match[3] || "22", 10),
  };
}

/** Keychain 에 등록된 값이 있으면 config.json 의 평문 값보다 우선한다 */
function resolveCredentials(configFile: Record<string, unknown>): ResolvedCredentials {
  const { username, host, port } = parseGatewayConnection((configFile.gatewayConnection as string) || "");
  const stored = loadCredentials(`${host}:${port}`);
  if (stored) return { ...stored, source: "keychain" };

  const gatewayPassword = (configFile.gatewayPassword as string) || "";
  return {
    username,
    gatewayPassword,
    kinitPassword: (configFile.kinitPassword as string) || "",
    source: gatewayPassword ? "config.json" : "none",
  };
}

/** 아이디·비밀번호를 뺀 설정을 돌려준다. 뺄 값이 없으면 null */
export function withoutPlaintextCredentials(configFile: Record<string, unknown>): Record<string, unknown> | null {
  const { username, host, port } = parseGatewayConnection((configFile.gatewayConnection as string) || "");
  if (!username && !("gatewayPassword" in configFile) && !("kinitPassword" in configFile)) return null;

  const cleaned: Record<string, unknown> = { ...configFile, gatewayConnection: `${host}:${port}` };
  delete cleaned.gatewayPassword;
  delete cleaned.kinitPassword;
  return cleaned;
}

export function removePlaintextCredentials(): boolean {
  const cleaned = withoutPlaintextCredentials(loadConfigFile());
  if (!cleaned) return false;

  const path = realpathSync(resolveConfigPath());
  const tempPath = `${path}.${process.pid}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(cleaned, null, 2)}\n`, { mode: 0o600 });
  renameSync(tempPath, path);
  return true;
}

function parseHostConfig(configFile: Record<string, unknown>): HostConfig {
  let allowedHosts: string[] = [];
  if (Array.isArray(configFile.allowedHosts)) {
    allowedHosts = configFile.allowedHosts as string[];
  }
  return { allowedHosts };
}

function parseServerInfo(configFile: Record<string, unknown>): ServerInfo {
  return (configFile.serverInfo as Record<string, unknown>) || {};
}

function loadConfig(): Config {
  const configFile = loadConfigFile();
  const { host, port } = parseGatewayConnection((configFile.gatewayConnection as string) || "");

  // info 처럼 접속하지 않는 명령이 Keychain 을 읽지 않도록 자격증명은 처음 쓸 때 조회한다
  let resolved: ResolvedCredentials | undefined;
  const credentials = (): ResolvedCredentials => (resolved ??= resolveCredentials(configFile));

  return {
    get credentials() {
      return credentials();
    },
    gateway: {
      host,
      port,
      get username() {
        return credentials().username;
      },
      get password() {
        return credentials().gatewayPassword;
      },
    },
    kerberos: {
      get password() {
        return credentials().kinitPassword;
      },
    },
    hosts: parseHostConfig(configFile),
    serverInfo: parseServerInfo(configFile),
    hostGroups: (configFile.hostGroups as Record<string, HostGroup>) || {},
    commandTimeoutSec: configFile.commandTimeoutSec as number | undefined,
  };
}

let _config: Config | null = null;

export const config = new Proxy({} as Config, {
  get: (_target, prop) => {
    _config ??= loadConfig();
    return Reflect.get(_config, prop);
  },
});
