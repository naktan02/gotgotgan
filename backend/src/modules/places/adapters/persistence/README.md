# 공용 장소 저장소

| 진입점 | 저장 책임 |
|---|---|
| [장소 판정](postgres-canonical-resolution-store.ts) | 하나의 트랜잭션에서 자원 키 순으로 잠근다. 같은 장소와 외부 ID에 대한 동시 결정을 순서대로 처리한다 |
| [공용 정보](postgres-canonical-place-knowledge.ts) | 정규화한 근거와 버전별 공개 정보를 관리한다 |
| [최소 정보](postgres-minimum-place-catalog.ts) | 목록에서 관측한 허용 필드를 같은 공용 정보 이력에 기록한다 |

[병합·분리·폐기](../../../../../../docs/domain/canonical-place.md)는 ID와 판정 이력을 지우지 않는다.
실행 계정에 과거 결정을 수정할 권한을 주지 않는다.
