# 서버 기능별 진입점

[모듈별 책임](../../../docs/architecture/module-boundaries.md)과 [폴더 배치 기준](../../../docs/architecture/module-layout.md)을 먼저 확인한다.

| 바꿀 기능 | 소스와 모듈 안내 |
|---|---|
| 개인 장소·방문·글 | [보관함](library/README.md) · [방문](visits/README.md) · [글](writing/README.md) |
| 회원·공개 범위 | [회원 권한](access/README.md) · [공개 프로필](profiles/README.md) |
| 외부 목록·수집 | [전송](transfers/README.md) · [출처별 처리](providers/README.md) · [관측](ingestion/README.md) |
| 공용 장소와 조회 | [장소 비교](resolution/README.md) · [장소 정보](places/README.md) · [검색](search/README.md) |
| 공용 정보의 참조 | [지역](areas/README.md) · [분류](taxonomy/README.md) · [미디어](media/README.md) |

## 관측을 공용 장소 명령으로 바꾸는 위치

```mermaid
sequenceDiagram
  participant I as ingestion
  participant A as 조립 코드
  participant P as places
  I-->>A: 정규화한 후보와 판단 근거
  alt 허용한 결정
    A->>P: 공용 장소 명령
    P-->>A: 공용 ID와 적용 결과
  else 판단 보류
    A-->>I: 검토 대상으로 유지
  end
```
