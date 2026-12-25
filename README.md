# 곳곳간

곳곳간은 여러 목록에 저장한 장소에서 지금 갈 곳을 고르도록 돕는다.
**[서비스 전체 흐름도](docs/product/vision-and-scope.md)** · [개발 계획과 진행 범위](docs/plans/personal-library.md)

제품명은 곳곳간, 저장소는 `gotgotgan`, 기존 계약 식별자는 `place`다.

| 하려는 일 | 시작점 |
|---|---|
| 서버 실행과 역할 확인 | [실행 구조](docs/architecture/overview.md) · [모듈 책임](docs/architecture/module-boundaries.md) |
| 장소를 가져오거나 직접 저장 | [사용 흐름](docs/product/user-journeys.md) · [외부 서비스별 근거](docs/integrations/saved-place-web-import-feasibility.md) |
| 개발 DB를 처음부터 준비 | [로컬 실행](docs/operations/local-development.md) · [DB와 수집 자료 정리](docs/operations/development-storage.md) |
| 테이블·쿼리 검토 | [개인 장소 DB](docs/data/personal-places.md) · [실측과 쿼리 점검](docs/data/2026-12-25-database-review.md) |
| 코드와 계약 확인 | [서버](backend/README.md) · [계약](packages/contracts/README.md) · [공통 용어](CONTEXT.md) |
| 그 밖의 문서 찾기 | [문서 지도](docs/README.md) |

현재 상태는 `source-only`다. 로그인·외부 서비스·배포 환경의 실제 연결은 별도로 확인한다.
다른 프로젝트의 소스나 DB에 의존하지 않고 저장소 루트에서 의존성을 설치한 뒤 검사한다.

```powershell
npm run check
```
