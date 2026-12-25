# exaone-relay

LG AI연구원의 EXAONE API를 AI 에이전트 앱에서 끊김 없이 쓰기 위한 작은 로컬 중계 서버입니다. LG의 공식 프로젝트가 아닌 개인 도구입니다.

## 왜 만들었나

사용하던 EXAONE API는 키 하나당 초당 1회만 요청을 받았습니다. 그런데 어떤 에이전트 앱은 새 작업을 시작할 때 제목 생성 요청과 본 요청을 동시에 보내고, 제한에 걸린 429 응답을 다시 시도하지 않아 작업이 바로 실패했습니다. 앱을 고칠 수 없어서 앱과 API 사이에 중계 서버를 두었습니다.

## 하는 일

- 요청 시작 간격을 1.1초 이상으로 맞춥니다.
- 초당 제한이나 서버 혼잡으로 온 429는 최대 6번, 60초 안에서 다시 시도합니다.
- 하루 한도 초과는 기다려도 풀리지 않으므로 그대로 돌려줍니다.
- 응답은 스트리밍 그대로 넘깁니다.
- API 키를 저장하지 않습니다. 앱이 보낸 `Authorization` 헤더를 그대로 넘기고, 로그에는 경로·상태 코드·재시도와 429 응답 문구 앞부분만 남깁니다.
- `127.0.0.1`에서만 요청을 받습니다.

## 실행

[Bun](https://bun.sh)이 필요합니다. 설치할 패키지는 없습니다.

```sh
bun relay.ts
curl http://127.0.0.1:18780/healthz   # ok
```

앱의 EXAONE `baseUrl`을 `http://127.0.0.1:18780/v1`로 바꾸고, API 키는 앱에 그대로 둡니다.

| 환경변수 | 기본값 |
|---|---|
| `EXAONE_RELAY_PORT` | `18780` |
| `EXAONE_RELAY_UPSTREAM` | `https://api.exaone.ai` |

## 테스트

```sh
bun test
```

가짜 서버로 요청 간격, 429 재시도, 하루 한도 처리를 확인합니다. API 키가 필요 없습니다.

## macOS에서 항상 켜 두기

`exaone-relay.plist.example`의 `__BUN__`, `__PROJECT_DIR__`, `__HOME__`을 실제 경로로 바꿔 `~/Library/LaunchAgents/local.exaone-relay.plist`로 저장합니다.

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.exaone-relay.plist
launchctl kickstart -k gui/$(id -u)/local.exaone-relay   # 코드 수정 후 재시작
launchctl bootout gui/$(id -u)/local.exaone-relay        # 제거
```

## 라이선스

MIT
