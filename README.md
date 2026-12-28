<p align="center">
  <a href="https://yakuku-yaru.today">
    <img src="docs/images/readme-hero.webp" alt="야크크 야르~ 섹시야구 — KBO 직관 캘린더, 승률 분석, 선수 카드, 스토브리그" width="100%" />
  </a>
</p>

# 야크크 야르~ 섹시야구

KBO 경기 일정에 직관·집관 기록을 쌓고, 선수 카드 수집과 스토브리그 현황까지 한곳에서 보는 야구 팬 웹앱입니다.  
직접 야구 보러 다니면서 필요했던 기능들을 하나씩 붙여 만든 개인 프로젝트로, 현재 실서버에서 운영 중입니다.

- **라이브 서비스**: [https://yakuku-yaru.today](https://yakuku-yaru.today)
- **API 문서 (Swagger)**: [https://yakuku-yaru.today/api-docs](https://yakuku-yaru.today/api-docs)
- **API 상태 확인**: [https://yakuku-yaru.today/api/health](https://yakuku-yaru.today/api/health)

---

## 화면 미리보기

| 선수 카드 (`/players`) | 스토브리그 FA·외국인 (`/fa`) |
| :---: | :---: |
| ![선수 카드 화면](docs/images/screen-players.webp) | ![스토브리그 화면](docs/images/screen-stove-league.webp) |

---

## 주요 기능

### 직관·집관 캘린더와 승률 분석
- 응원 팀을 고르면 팀 로고와 테마 컬러가 앱 전체에 반영됩니다.
- 월간·주간 캘린더에서 전체 경기, 내 팀 경기, 직관·집관 여부, 기록이 있는 날만 골라 볼 수 있습니다.
- 경기별 직관/집관 기록에 메모, 사진(WebP 자동 변환), 동행자 태그를 남깁니다. 동행자가 수락하면 상대방 캘린더와 승률에도 반영됩니다.
- 스코어는 KBO 동기화 결과를 기준으로 고정하며, 시즌 직관 승률과 상대 전적, 명예 타이틀(`승리요정`, `지박령`, `보살` 등)을 자동 집계합니다.
- 경기 상세 화면에서 선발 투수 성적(ERA·WHIP·WAR·QS), 선발 라인업, 박스스코어를 확인합니다.

### KBO 선수 카드와 직관 승급
- 현역 선수 전체와 2글자 이상 검색 시 은퇴·이적 선수까지 조회해 시즌별·통산 카드를 모을 수 있습니다.
- 기본 등급은 KBO 정규시즌 기록 기반 종합 점수(타자 OPS·타석 보정, 투수 ERA·이닝 보정)로 나뉩니다: **골드(80+)** · **실버(70~79)** · **브론즈(69 이하)**.
- 보유 카드 중 최대 3장을 **대표 카드**로 지정하면 공개 프로필과 팬 목록에 노출됩니다.
- 대표 카드로 설정한 선수가 출전한 경기를 올해(KST) 직관한 횟수에 따라 **플래티넘(5회)** · **다이아(10회)** · **레전드(20회)**로 승급합니다(매년 초기화).

### 스토브리그·순위·예상 순위
- 정규시즌 팀 순위, 포스트시즌 대진표, 몬테카를로 시뮬레이션 기반 시즌 예상 순위를 제공합니다.
- FA 명단, 잔류·이적 계약 조건, 보상선수, 외국인 선수(재계약·새 외국인·결별) 현황을 팀별로 정리합니다.

### 팬 커뮤니티·구장 정보·응원가
- **팬 라운지(`/posts`)**: 후기·잡담 게시글 CRUD, 검색, 페이징, 댓글, 댓글 알림, 신고.
- **팬 찾기(`/fans`)**: 응원팀·닉네임 검색, 팔로우, 직관 인연 수, 대표 선수 카드 미리보기, 공개 프로필.
- **구장 정보(`/stadiums`)**: 구장별 좌석 배치도, 맛집·주차 팁 공유, 개인 구장 메모.
- **응원가(`/cheers`)**: 구단별·선수별 응원가 가사와 영상 모음.
- **관리자 콘솔(`/admin`)**: 사용자·게시글·신고 관리, FA·외국인 수동 입력, KBO 동기화 작업 수동 실행.
- **PWA**: 모바일 홈 화면 설치와 오프라인 안내 페이지를 지원합니다.

---

## 기술 스택

| 구분 | 구성 |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, TanStack Query, Zustand, Custom CSS |
| Backend | Node.js 22, Express, TypeScript, MySQL 8.4 (`mysql2`), Sharp, Nodemailer, node-cron |
| Auth & Security | HttpOnly Cookie JWT + Refresh Token 회전(슬라이딩 만료), bcrypt, 이메일 인증번호, Nonce CSP, Origin 검사, Rate Limit |
| Observability & Docs | Swagger / OpenAPI 3, Sentry (`@sentry/nextjs`, `@sentry/node`), 서버 오류 메일 알림 |
| Infra & Deploy | Docker Compose, Google Cloud Compute Engine, Caddy(TLS), Nginx Gateway, GitHub Actions (GHCR + GCP WIF + IAP SSH) |

---

## 아키텍처

```mermaid
flowchart LR
  User["Browser / PWA"] -->|HTTPS 443| Caddy["Caddy\nTLS · Maintenance Fallback"]
  Caddy --> Nginx["Nginx Gateway\nRate Limit · Conn Limit"]
  Nginx -->|"/"| Web["Next.js Web\n:3000"]
  Nginx -->|"/api · /uploads · /api-docs"| Api["Express API\n:4000"]
  Web -.->|"SSR / Revalidate"| Api
  Api --> MySQL[("MySQL 8.4")]
  Api --> Uploads[("Docker Volume\n/uploads")]
  Cron["Host Cron / API Job"] --> Api
  Api -->|"Schedule · Standings · BoxScore · Cards"| KBO["KBO Web Data"]
```

- 외부에 열린 포트는 `80/443`뿐이며, `web(3000)`·`api(4000)`는 loopback에, `mysql`은 Docker 내부 네트워크에만 바인딩합니다.
- 운영 서버 VM에는 직접 빌드하지 않고, GitHub Actions에서 검사(`lint`, `typecheck`, `test`) 통과 후 GHCR 이미지를 푸시해 IAP 터널 + 명령 제한 배포 키(`yakuku-deploy`)로 교체합니다.

---

## 프로젝트 구조

```text
yakuku-yaru/
├── apps/
│   ├── api/                 # Express API, MySQL 스키마·마이그레이션, KBO 동기화 모듈
│   └── web/                 # Next.js App Router 프론트엔드, PWA
├── infra/
│   └── nginx/               # 리버스 프록시·속도 제한 게이트웨이 설정
├── scripts/
│   ├── deploy/              # 제한된 배포 전용 SSH 래퍼 및 원격 배포 스크립트
│   └── kbo-sync/            # 운영 서버 cron용 KBO 동기화 래퍼 스크립트
├── docs/                    # 설계, API 명세, DB, 보안, 배포 문서
├── docker-compose.yml       # 로컬 개발용 MySQL 구성
├── docker-compose.prod.yml  # 운영용 Web/API/MySQL/Nginx/Caddy 구성
└── Caddyfile                # 운영 HTTPS 리버스 프록시 설정
```

---

## 로컬 실행

Node.js 22+, npm, Docker Desktop이 필요합니다.

```bash
cp .env.example .env
npm install
docker compose up -d mysql
npm run dev
```

웹과 API를 따로 띄울 때:

```bash
npm run dev:web
npm run dev:api
```

| 서비스 | 로컬 주소 |
| --- | --- |
| Web | `http://localhost:3000` |
| API Health | `http://localhost:4000/api/health` |
| Swagger UI | `http://localhost:4000/api-docs` |
| OpenAPI JSON | `http://localhost:4000/api-docs.json` |

### KBO 데이터 수동 동기화 (로컬)

```bash
npm run sync:kbo-schedule:dev --workspace @yakuku-yaru/api -- --mode=week
npm run sync:kbo-standings:dev --workspace @yakuku-yaru/api
npm run sync:kbo-players:dev --workspace @yakuku-yaru/api
npm run sync:kbo-player-cards:dev --workspace @yakuku-yaru/api
npm run sync:kbo-game-center:dev --workspace @yakuku-yaru/api -- --mode=today
npm run sync:kbo-free-agents:dev --workspace @yakuku-yaru/api
```

운영 환경에서는 `scripts/kbo-sync/` 스크립트와 API 내장 보충 스케줄, `/admin` 데이터 갱신 탭을 함께 사용합니다.

### 검증 명령

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

---

## 문서

- [제품 명세](docs/product-spec.md) · [프론트엔드 구조](docs/frontend-spec.md) · [디자인 시스템](docs/design-system.md)
- [아키텍처](docs/architecture.md) · [데이터베이스 설계](docs/database.md) · [API 명세](docs/api-spec.md)
- [KBO 데이터 동기화](docs/kbo-data-sync.md) · [데이터 갱신 명령 모음](docs/data-refresh-commands.md)
- [보안 구성](docs/security.md) · [Docker 설정](docs/docker-setup.md) · [운영 배포 가이드](docs/deployment.md)
- [PWA 명세](docs/pwa-spec.md) · [DB 초기화 가이드](docs/db-reset.md)

---

## 참고 사항

- 비공식 팬 프로젝트이며 KBO 및 각 구단과 제휴 관계가 없습니다. 구단명·로고·선수 이미지 등의 권리는 각 권리자에게 있습니다.
- KBO 데이터는 공개 공식 API가 아닌 KBO 웹 데이터를 파싱해 동기화하므로, 원본 페이지 구조가 바뀌면 파서 수정이 필요할 수 있습니다.
