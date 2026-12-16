import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const spawnSync = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawnSync }));

const ACCOUNT = "gateway.example.com:22";
const CREDENTIALS = { username: "deploy", gatewayPassword: 'p"w $`한글', kinitPassword: "" };
const PLAINTEXT = {
  gatewayConnection: "olduser@gateway.example.com:22",
  gatewayPassword: "old-gw",
  kinitPassword: "old-kinit",
  allowedHosts: ["server1"],
  serverInfo: { user: "appuser" },
  hostGroups: { "server*": { env: "알파" } },
};

let items: Map<string, string>;

/** security 명령의 저장·조회를 메모리로 흉내 낸다 */
function fakeSecurity(_bin: string, args: string[], options: { input?: string }) {
  if (args[0] === "-i") {
    const match = /-a (\S+) -X ([0-9a-f]+)\n$/.exec(options.input ?? "");
    if (!match) return { status: 2, stdout: "", stderr: "" };
    items.set(match[1], Buffer.from(match[2], "hex").toString());
    return { status: 0, stdout: "", stderr: "" };
  }
  const value = items.get(args[args.indexOf("-a") + 1]);
  return value === undefined
    ? { status: 44, stdout: "", stderr: "not found" }
    : { status: 0, stdout: `${value}\n`, stderr: "" };
}

beforeEach(() => {
  items = new Map();
  spawnSync.mockReset().mockImplementation(fakeSecurity);
  vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
  vi.resetModules();
});
afterEach(() => vi.restoreAllMocks());

describe("Keychain 저장소", () => {
  it("특수문자·한글이 섞인 값을 그대로 저장하고 읽는다", async () => {
    const { saveCredentials, loadCredentials } = await import("../credentials.js");
    saveCredentials(ACCOUNT, CREDENTIALS);
    expect(loadCredentials(ACCOUNT)).toEqual(CREDENTIALS);
  });

  it("비밀번호를 프로세스 인자로 넘기지 않는다", async () => {
    const { saveCredentials } = await import("../credentials.js");
    saveCredentials(ACCOUNT, CREDENTIALS);
    expect(spawnSync.mock.calls[0][1]).toEqual(["-i"]);
  });

  it("항목이 없으면 null, 잠김 등 다른 실패는 예외", async () => {
    const { loadCredentials } = await import("../credentials.js");
    expect(loadCredentials(ACCOUNT)).toBeNull();
    spawnSync.mockReturnValue({ status: 36, stdout: "", stderr: "interaction not allowed" });
    expect(() => loadCredentials(ACCOUNT)).toThrow("Keychain 읽기 실패 (code: 36)");
  });

  it("다시 읽은 값이 다르면 저장 실패로 처리한다", async () => {
    const { saveCredentials } = await import("../credentials.js");
    spawnSync.mockImplementation((_bin: string, args: string[]) =>
      args[0] === "-i" ? { status: 0, stdout: "", stderr: "" } : { status: 44, stdout: "", stderr: "" });
    expect(() => saveCredentials(ACCOUNT, CREDENTIALS)).toThrow("저장 검증 실패");
  });
});

describe("설정의 자격증명", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "gw-ssh-test-"));
    path = join(dir, "config.json");
    writeFileSync(path, JSON.stringify(PLAINTEXT), { mode: 0o644 });
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  async function loadConfigModule() {
    const module = await import("../config.js");
    module.setConfigPath(path);
    return module;
  }

  it("Keychain 에 없으면 config.json 의 평문 값을 쓴다", async () => {
    const { config } = await loadConfigModule();
    expect(config.credentials.source).toBe("config.json");
    expect(config.gateway.username).toBe("olduser");
    expect(config.gateway.password).toBe("old-gw");
    expect(config.kerberos.password).toBe("old-kinit");
  });

  it("Keychain 값이 config.json 보다 우선한다", async () => {
    const { saveCredentials } = await import("../credentials.js");
    saveCredentials(ACCOUNT, CREDENTIALS);
    const { config } = await loadConfigModule();
    expect(config.credentials.source).toBe("keychain");
    expect(config.gateway.username).toBe("deploy");
    expect(config.kerberos.password).toBe("");
  });

  it("호스트 정보만 읽을 때는 Keychain 을 조회하지 않는다", async () => {
    const { config } = await loadConfigModule();
    expect(config.hostGroups).toEqual(PLAINTEXT.hostGroups);
    expect(config.gateway.host).toBe("gateway.example.com");
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it("평문 제거는 아이디·비밀번호만 빼고 나머지를 보존하며 600 권한으로 쓴다", async () => {
    const { removePlaintextCredentials } = await loadConfigModule();
    expect(removePlaintextCredentials()).toBe(true);

    const { allowedHosts, serverInfo, hostGroups } = PLAINTEXT;
    expect(JSON.parse(readFileSync(path, "utf-8"))).toEqual({
      gatewayConnection: ACCOUNT, allowedHosts, serverInfo, hostGroups,
    });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["config.json"]);
    expect(removePlaintextCredentials()).toBe(false);
  });
});

describe("kinit 비밀번호 기본값", () => {
  it("Gateway 와 같은 값을 쓰고 있었으면 바뀐 비밀번호를 따라가고, 따로 쓰던 값과 사용 안 함은 유지한다", async () => {
    const { defaultKinitPassword } = await import("../commands/credential.js");
    expect(defaultKinitPassword({ username: "u", gatewayPassword: "old", kinitPassword: "old" }, "new")).toBe("new");
    expect(defaultKinitPassword({ username: "u", gatewayPassword: "old", kinitPassword: "other" }, "new")).toBe("other");
    expect(defaultKinitPassword({ username: "u", gatewayPassword: "old", kinitPassword: "" }, "new")).toBe("");
    expect(defaultKinitPassword({ username: "", gatewayPassword: "", kinitPassword: "" }, "new")).toBe("new");
  });
});
