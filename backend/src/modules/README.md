# Backend Module 안내

`src/modules/` 아래의 각 폴더는 하나의 업무 기능을 맡는다.
실제 기능이 생겼을 때만 새 Module을 만든다.

기본 구조:

```text
<module>/
  README.md
  domain/
  application/
  adapters/
  transport/
  tests/
```

필요한 폴더만 만든다.
모든 Module에 똑같은 빈 구조를 미리 만들지 않는다.

## 주요 Module

| Module | 맡는 일 |
|---|---|
| `access` | 회원, 동의, 역할과 권한 |
| `places` | Canonical Place와 redirect·병합·분리 |
| `taxonomy` | 장소 분류 |
| `library` | Collection, Tag, 개인 평점 |
| `visits` | 방문 기록 |
| `writing` | 메모와 글 |
| `profiles` | 공개 Profile |
| `search` | 검색용 읽기 데이터 |
| `providers` | 외부 장소 서비스 연결 |
| `ingestion` | 외부 관찰 자료와 후보 기록 |
| `resolution` | 같은 장소인지 비교하는 근거 |
| `transfers` | 가져오기·내보내기 |
| `administration` | 운영자 관리 흐름 |

## Module 사이 규칙

한 Module이 다른 Module의 table이나 내부 파일을 직접 사용하지 않는다.
필요한 기능은 상대 Module의 공개 Interface를 통해 조립 코드가 연결한다.

예:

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

후보나 비교 점수가 기록됐다는 이유만으로 Canonical Place를 자동 변경하지 않는다.

## DB

DB Adapter는 해당 Module 안에 둔다.
저장소 전체가 공유하는 `repositories/` 폴더를 만들지 않는다.

Query와 Command가 성격이 크게 다르면 공개 Interface를 나눈다.
목록 API에는 page size와 cursor 제한을 둔다.

## 공개 데이터

개인 Library, Visit와 Writing 정보는 공개 화면에 자동으로 섞지 않는다.
공개용 데이터는 별도 허용 목록 형태로 만든다.

Search도 다른 Module table을 직접 join하지 않는다.
필요한 검색용 데이터를 자기 읽기 모델로 받는다.

## 새 Module을 만들기 전

1. 기존 Module이 맡을 수 없는 새 업무 책임인지 확인한다.
2. DB와 공개 Interface를 누가 관리할지 정한다.
3. 다른 Module 내부를 직접 참조하지 않는지 확인한다.
4. 실제 구현과 테스트가 있을 때 폴더를 만든다.
