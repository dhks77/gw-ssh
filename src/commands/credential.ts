import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { config, removePlaintextCredentials } from "../config.js";
import { isKeychainSupported, saveCredentials } from "../credentials.js";
import type { Credentials } from "../credentials.js";

const DISABLE_KINIT = "-";

/** Enter 를 눌렀을 때의 kinit 비밀번호. 첫 등록이거나 Gateway 와 같은 값을 쓰고 있었으면 새 Gateway 비밀번호를 따라간다 */
export function defaultKinitPassword(current: Credentials, gatewayPassword: string): string {
  const isFirstEntry = !current.gatewayPassword;
  const isShared = current.kinitPassword === current.gatewayPassword;
  return isFirstEntry || isShared ? gatewayPassword : current.kinitPassword;
}

function describeKinitDefault(kinitDefault: string, gatewayPassword: string): string {
  if (!kinitDefault) return "사용 안 함 유지";
  return kinitDefault === gatewayPassword ? "Gateway 와 동일" : "기존 값 유지";
}

async function promptCredentials(current: Credentials): Promise<Credentials> {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  rl.on("SIGINT", () => {
    rl.close();
    console.error("\n취소했습니다. 변경된 내용이 없습니다.");
    process.exit(130);
  });

  const askHidden = async (prompt: string): Promise<string> => {
    const answer = rl.question(prompt);
    muted = true;
    const value = await answer;
    muted = false;
    process.stdout.write("\n");
    return value;
  };

  try {
    const idHint = current.username ? ` (Enter: ${current.username} 유지)` : "";
    const username = (await rl.question(`Gateway 아이디${idHint}: `)).trim() || current.username;
    if (!username) throw new Error("아이디가 필요합니다.");

    const passwordHint = current.gatewayPassword ? " (Enter: 기존 값 유지)" : "";
    const gatewayPassword = (await askHidden(`Gateway 비밀번호${passwordHint}: `)) || current.gatewayPassword;
    if (!gatewayPassword) throw new Error("Gateway 비밀번호가 필요합니다.");

    const kinitDefault = defaultKinitPassword(current, gatewayPassword);
    const kinitHint = describeKinitDefault(kinitDefault, gatewayPassword);
    const kinitInput = await askHidden(`Kerberos 비밀번호 (Enter: ${kinitHint}, ${DISABLE_KINIT}: 사용 안 함): `);
    const kinitPassword = kinitInput === DISABLE_KINIT ? "" : kinitInput || kinitDefault;

    return { username, gatewayPassword, kinitPassword };
  } finally {
    rl.close();
  }
}

export function registerCredentialCommand(program: Command): void {
  program
    .command("credential")
    .description("아이디·비밀번호를 macOS Keychain 에 등록하거나 변경합니다 (config.json 의 평문 값은 제거)")
    .action(async () => {
      try {
        if (!isKeychainSupported()) throw new Error("자격증명 저장은 macOS Keychain 만 지원합니다.");
        if (!process.stdin.isTTY) throw new Error("비밀번호를 입력받아야 하므로 터미널에서 직접 실행하세요.");

        const account = `${config.gateway.host}:${config.gateway.port}`;
        console.log(`Gateway: ${account}`);
        saveCredentials(account, await promptCredentials(config.credentials));
        console.log("Keychain 에 저장했습니다.");
        if (removePlaintextCredentials()) {
          console.log("config.json 에서 평문 아이디·비밀번호를 제거했습니다.");
        }
        console.log("gw-ssh status 로 접속을 확인하세요.");
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    });
}
