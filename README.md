# gw-ssh

SSH Gateway를 경유하여 원격 서버에 명령을 실행하고 파일을 전송하는 CLI 도구입니다.

## 기능

- SSH Gateway를 경유한 원격 서버 명령 실행 (실시간 스트리밍 출력)
- 여러 호스트 병렬 실행 (Gateway 인증 1회 + 내부 fan-out)
- Gateway 경유 SCP 파일 업로드/다운로드 (바이너리 무결성 보장)
- Kerberos 인증 (kinit) 지원
- 원격 명령어 타임아웃으로 프로세스 hang 방지
- 호스트 허용 목록으로 접속 제한
- 아이디·비밀번호를 macOS Keychain 에 암호화 저장

## 설치

```bash
npm install
npm run build
npm link        # gw-ssh 명령어 글로벌 등록
```

## 설정

### config.json 생성

```json
{
  "gatewayConnection": "gateway.example.com:22",
  "allowedHosts": ["server1", "server2"],
  "commandTimeoutSec": 300,
  "serverInfo": {
    "user": "default-ssh-user",
    "logPaths": {
      "app": "/var/log/app"
    }
  }
}
```

### 아이디·비밀번호 등록과 변경

```bash
gw-ssh credential
```

아이디, Gateway 비밀번호, Kerberos 비밀번호를 차례로 입력받아 macOS Keychain 에 저장합니다. 비밀번호가 바뀌었을 때도 같은 명령을 실행합니다.

- Enter 를 누르면 기존 값을 유지합니다. Kerberos 비밀번호는 Gateway 와 같은 값을 쓰고 있었으면 새 Gateway 비밀번호를 따라갑니다
- Kerberos 비밀번호에 - 를 입력하면 kinit 을 생략합니다
- config.json 에 평문 아이디·비밀번호가 있으면 기존 값으로 읽어 Keychain 으로 옮기고 파일에서 제거합니다
- 비밀번호 입력이 필요하므로 터미널에서 직접 실행합니다

macOS 가 아니면 config.json 의 gatewayConnection 에 user@ 를 붙이고 gatewayPassword, kinitPassword 를 평문으로 적습니다.

### 설정 파일 경로 지정

```bash
# 방법 1: 환경변수 (~/.zshrc 등에 추가)
export CONFIG_FILE=/path/to/config.json

# 방법 2: --config 옵션
gw-ssh -c /path/to/config.json <command>
```

## 설정 옵션

| 키 | 설명 | 기본값 |
|---|---|---|
| `gatewayConnection` | Gateway SSH 연결 (host:port 또는 user@host:port) | 필수 |
| `gatewayPassword` | Gateway SSH 비밀번호 평문. Keychain 에 등록하면 쓰지 않음 | - |
| `kinitPassword` | Kerberos 인증 비밀번호 평문. Keychain 에 등록하면 쓰지 않음 | - |
| `allowedHosts` | 접속 허용 호스트 목록 | [] (모두 허용) |
| `commandTimeoutSec` | 원격 명령어 타임아웃 (초). GNU timeout으로 래핑 | 300 |
| `serverInfo` | 서버 메타 정보 (user, logPaths 등) | {} |

hostGroups 는 호스트 글롭 패턴(*, ?)을 키로 하는 메타 정보입니다. env(운영·알파·베타 등), description, 경로 등을 자유 형식으로 적고 gw-ssh info 가 읽습니다. 여러 서버군이 공유하는 자원(공유 스토리지 등)은 특정 그룹이 아니라 serverInfo 에 둡니다.

```json
"hostGroups": {
  "server*": { "env": "운영", "description": "...", "logPaths": { "nginx": "/var/log/nginx" } }
}
```

### 환경변수

| 변수 | 설명 |
|---|---|
| `CONFIG_FILE` | config.json 파일 경로 |
| `DEBUG` | 디버그 로그 활성화 (`true`/`false`) |

## 사용법

### 명령 실행

```bash
gw-ssh exec <host> <command> [-u user] [-j jobs] [--buffered]
```

```bash
# 단일 호스트
gw-ssh exec server1 "hostname"
gw-ssh exec server1 "uptime" -u appuser

# 로그 조회
gw-ssh exec server1 "tail -100 /var/log/app/app.log"
gw-ssh exec server1 "grep ERROR /var/log/app/app.log | tail -20"
```

`-u`를 생략하면 `serverInfo.user` 값을 사용합니다.

#### 여러 호스트 병렬 실행

`<host>` 에 **쉼표로 구분한 CSV** 를 넘기면 자동으로 병렬 모드로 동작합니다. Gateway 인증/Kerberos ticket 은 1회만 수행되고, gateway→target 구간에서 fan-out 됩니다.

```bash
# 3개 호스트에서 동시에 실행 (기본 동시성 5)
gw-ssh exec server1,server2,server3 "hostname && uptime"
# [server1] server1
# [server1]  15:02:31 up 42 days, ...
# [server2] server2
# [server2]  15:02:31 up 12 days, ...
# [server3] server3
# [server3]  15:02:31 up  7 days, ...
# ✓ 3/3 성공

# 동시성 제한 변경 (gateway 부하 고려해 3~10 권장)
gw-ssh exec h1,h2,h3,h4,h5,h6,h7,h8 "uptime" -j 10

# 호스트별로 출력을 모아 순서대로 표시 (스트리밍 대신 버퍼드 모드)
gw-ssh exec h1,h2 "cat /etc/hostname" --buffered
```

일부 호스트만 실패하면 종료 코드 1 로 실패 요약이 stderr 에 출력됩니다.

### 파일 업로드

```bash
gw-ssh upload <host> <remotePath> [options] [-u user] [-j jobs]
```

```bash
# 텍스트 내용 직접 업로드
gw-ssh upload server1 /tmp/hello.txt --content "hello world"

# 로컬 파일 업로드 (바이너리 포함 - gzip, zip, 실행파일 등)
gw-ssh upload server1 /tmp/app.tar.gz --file ./app.tar.gz

# 여러 호스트에 같은 파일 동시 배포 (CSV 지정 시 병렬 모드)
gw-ssh upload server1,server2,server3 /tmp/app.tar.gz --file ./app.tar.gz
```

다중 호스트 업로드 시 로컬→gateway 전송은 **1회**, gateway→각 target 은 병렬로 fan-out. 파일이 크거나 호스트 수가 많을수록 로컬 대역폭 절감 효과가 큼.

### 파일 다운로드

```bash
gw-ssh download <host> <remotePath> [options] [-u user] [-j jobs]
```

```bash
# 표준 출력으로 내용 확인
gw-ssh download server1 /etc/hosts

# 로컬 파일로 저장
gw-ssh download server1 /etc/hosts -o ./downloaded-hosts.txt

# 바이너리 파일도 무결성 유지 (gzip, zip, 실행파일 등)
gw-ssh download server1 /var/app/release.tar.gz -o ~/Downloads/release.tar.gz

# 여러 호스트에서 동시에 다운로드 — -o 에 디렉토리 지정, 파일명 앞에 호스트 접두
gw-ssh download server1,server2 /var/log/app.log -o ~/Downloads/
# → ~/Downloads/server1-app.log
# → ~/Downloads/server2-app.log
```

`-o` 는 단일 호스트일 때 파일 경로, 다중 호스트일 때 **이미 존재하는 디렉토리** 경로여야 합니다.

다중 호스트 다운로드에서 일부 호스트만 실패한 경우, 성공한 호스트의 파일은 `-o` 디렉토리에 그대로 남습니다. 전체 rollback 이 필요하면 수동 삭제.

### 설정 확인

```bash
gw-ssh config
```

credentialSource 로 자격증명을 Keychain 에서 읽는지 config.json 평문에서 읽는지 표시합니다.

### 호스트 정보 조회

호스트에 매칭되는 hostGroups 항목과 serverInfo 를 함께 출력합니다. Gateway 에 접속하지 않습니다.

```bash
gw-ssh info server1
gw-ssh info server1,server2   # CSV 가능
```

- 매칭 그룹은 구체적인 패턴(와일드카드 외 글자가 많은 순)부터 나열합니다
- env 는 가장 구체적인 그룹의 값을 씁니다. 어느 그룹에도 없으면 "판별 불가 — 운영으로 간주" 로 표시합니다
- 비밀번호 필드는 출력하지 않습니다

### 연결 테스트

```bash
gw-ssh status
```

## 보안

- 아이디·비밀번호는 `gw-ssh credential` 로 macOS Keychain 에 저장하세요. config.json 이나 백업본이 유출돼도 비밀번호가 나오지 않습니다
- Keychain 은 파일 유출을 막지만, 로그인된 내 계정으로 실행되는 프로그램은 `security` 명령으로 값을 읽을 수 있습니다
- **config.json**에는 내부 호스트 정보가 들어 있으므로 git에 커밋하지 마세요
- `allowedHosts`로 접속 가능한 서버를 제한합니다
- Base64 인코딩 + 셸 인젝션 방지 패턴으로 명령어 안전성 확보
- 예외 발생 시에도 SSH 세션 자동 정리

## 라이선스

MIT
