# 곳곳간 문서 지도

**[서비스 전체 흐름도](product/vision-and-scope.md)** · [개발 계획과 진행 범위](plans/personal-library.md) · [서버 실행 구조](architecture/overview.md)
[저장소 실행 기준](../README.md)과 [설계 결정](adr/README.md)을 구분한다.

| 궁금한 점 | 문서 |
|---|---|
| 개인 장소를 언제 저장하고 어디까지 공개하는가 | [제품](product/README.md) · [장소와 개인 기록](domain/README.md) |
| 어떤 모듈과 프로세스가 맡는가 | [구조](architecture/README.md) · [서버 모듈](../backend/src/modules/README.md) |
| 어떤 호출과 권한이 필요한가 | [API](api/README.md) · [계약](../packages/contracts/README.md) · [보안](security/README.md) |
| 지도·가져오기·AI가 어디까지 연결됐는가 | [외부 연동](integrations/README.md) |
| 무엇을 저장하고 언제 지우는가 | [데이터](data/README.md) · [개발 저장 공간](operations/development-storage.md) |
| 어떻게 실행하고 검증하는가 | [운영](operations/README.md) · [검증](testing/README.md) · [장애 기록](incidents/README.md) |

구현 여부는 코드·계약·테스트에서, 실제 가동 여부는 대상 환경에서 확인한다.
단계와 통과 조건은 계획에, 측정값은 날짜가 있는 점검 기록에 둔다.
