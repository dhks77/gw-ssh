import { spawnSync } from "node:child_process";

export interface Credentials {
  username: string;
  gatewayPassword: string;
  /** 빈 문자열이면 kinit 을 생략한다 */
  kinitPassword: string;
}

const SECURITY_BIN = "/usr/bin/security";
const SERVICE = "gw-ssh";
const EXIT_ITEM_NOT_FOUND = 44;

export function isKeychainSupported(): boolean {
  return process.platform === "darwin";
}

/** @param account Gateway 의 host:port — 자격증명은 Gateway 단위로 저장된다 */
export function loadCredentials(account: string): Credentials | null {
  if (!isKeychainSupported()) return null;

  const result = spawnSync(SECURITY_BIN, ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], {
    encoding: "utf-8",
  });
  if (result.status === EXIT_ITEM_NOT_FOUND) return null;
  if (result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim();
    throw new Error(`Keychain 읽기 실패 (code: ${result.status}): ${reason}`);
  }
  return JSON.parse(Buffer.from(result.stdout.trim(), "base64").toString("utf-8")) as Credentials;
}

export function saveCredentials(account: string, credentials: Credentials): void {
  if (!isKeychainSupported()) {
    throw new Error("자격증명 저장은 macOS Keychain 만 지원합니다.");
  }

  // security 는 ASCII 가 아닌 값을 hex 로 출력해 원문과 구분되지 않으므로 base64 로 저장한다
  const encoded = Buffer.from(JSON.stringify(credentials)).toString("base64");
  const hex = Buffer.from(encoded).toString("hex");

  // 인자로 넘기면 ps 로 비밀번호가 보이므로 명령 전체를 stdin 으로 넘긴다
  const result = spawnSync(SECURITY_BIN, ["-i"], {
    input: `add-generic-password -U -s ${SERVICE} -a ${account} -X ${hex}\n`,
    encoding: "utf-8",
  });
  if (result.status !== 0) {
    throw new Error(`Keychain 저장 실패 (code: ${result.status})`);
  }

  const stored = loadCredentials(account);
  if (JSON.stringify(stored) !== JSON.stringify(credentials)) {
    throw new Error("Keychain 저장 검증 실패: 다시 읽은 값이 입력값과 다릅니다.");
  }
}
