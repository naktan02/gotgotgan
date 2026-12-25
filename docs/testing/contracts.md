# 공개 계약은 어떻게 검증하는가

| 변경 | 통과 기준 |
|---|---|
| HTTP·장소 참조 | [Zod 원본](../../packages/contracts/src/)을 수정한다. 서버와 웹은 같은 공개 형식과 열거형을 사용한다 |
| 생성 결과 | 임시 경로에 다시 만든 OpenAPI와 JSON Schema가 저장소 산출물과 바이트 단위로 같다 |
| 버전 | 계약 식별자와 제공 상태를 검사한다. 호환이 깨지면 [버전 변경 규칙](../api/errors-and-versioning.md)에 따라 주 버전과 전환 근거를 남긴다 |
| 배포 | [배포 선언](../../deploy/release-source.v1.json)의 이미지와 실행 역할을 대조한다. 같은 커밋의 이미지별 `linux/amd64` 해시와 독립적인 SBOM·출처 증명을 확인한다 |

원본을 바꾼 경우에만 첫 명령으로 생성한다. 두 번째 명령은 검증용이다.

```powershell
npm run generate:contracts
npm run check:contracts
```

게시 승인과 같은 커밋의 검사 결과, 고정 이미지 확인은 [배포 절차](../../deploy/README.md)에서 검증한다.
제품 빌드에 운영 전환 권한을 주지 않는다.
