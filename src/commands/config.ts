import { Command } from "commander";
import { config } from "../config.js";
import { testConnection, disconnect } from "../ssh.js";

const CREDENTIAL_SOURCE_LABEL = {
  keychain: "Keychain",
  "config.json": "config.json 평문 — gw-ssh credential 로 옮기세요",
  none: "없음 — gw-ssh credential 로 등록하세요",
};

export function registerConfigCommands(program: Command): void {
  program
    .command("config")
    .description("현재 설정 정보를 출력합니다")
    .action(() => {
      console.log(JSON.stringify({
        gateway: `${config.gateway.username || "(아이디 미등록)"}@${config.gateway.host}:${config.gateway.port}`,
        credentialSource: CREDENTIAL_SOURCE_LABEL[config.credentials.source],
        allowedHosts: config.hosts.allowedHosts.length > 0
          ? config.hosts.allowedHosts
          : "(제한 없음)",
        serverInfo: config.serverInfo,
        commandTimeoutSec: config.commandTimeoutSec ?? 300,
      }, null, 2));
    });

  program
    .command("status")
    .description("Gateway 연결을 테스트합니다")
    .action(async () => {
      try {
        const result = await testConnection();
        console.log(`Gateway 연결: 성공`);
        console.log(`Kerberos 인증: ${result.kerberos ? "성공" : "미사용"}`);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(`Gateway 연결 실패: ${msg}`);
        process.exit(1);
      } finally {
        disconnect();
      }
    });
}
