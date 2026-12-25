# 파일 만료와 DB 본문 삭제를 따로 확인한다

| 저장 경로 | 만료 처리 | 남는 자료 |
|---|---|---|
| ingestion 암호화 파일 | `--sweep-expired-captures`가 파일을 지운 뒤 삭제 시각을 기록한다 | 분류·체크섬·변환기 버전과 만료 근거 |
| transfers 커넥터 v2 | 명세나 권한의 만료 처리만으로 본문 삭제를 보장하지 않는다 | `connector_capture_chunks.payload`의 JSONB와 파생 스냅샷 |
| 웹 공유 링크 | [작업자](../operations/worker-runtime.md)가 단기 암호화 자료를 처리한다 | 검토용 정규화 결과는 별도 수명을 갖는다 |

```mermaid
flowchart TD
  subgraph svc["곳곳간"]
    A["파일 수신"] -->|"✅ 암호화"| F["비공개 저장소"]
    F -->|"✅ 기한 경과 후 파일 삭제"| D["삭제 시각 기록"]
    B["v2 조각 수신"] -->|"✅ JSONB 기록"| C["전송 DB"]
    C -->|"✅ 검토용 변환"| S["항목 스냅샷"]
    C -.->|"❌ 명세 만료만으로 삭제 불충분"| R["파생본도 점검"]
  end
```

[전송 테이블](../../backend/migrations/000042_cut_over_transfer_operations.ts)과
[삭제 결과](../../backend/src/modules/transfers/adapters/persistence/postgres-transfer-operations.ts)의 `physicalDeletionPerformed`를 구분한다.
삭제 요청을 실제 삭제 완료로 안내하지 않는다.

## 새 가져오기 경로를 켜기 전

- 출처별 허용 기한을 정한다. 미정일 때는 장기 원본 저장을 켜지 않는다.
- 확정·취소·만료마다 재처리에 필요한 최소 근거를 정하고 원문과 중복 파생본을 지운다.
- 삭제 중단 후 재시도, 남은 바이트와 행, 백업 복원 뒤 재삭제를 검사한다. 일반 로그·브라우저에 원문과 경로를 남기지 않는다.
- 별도 저장 구현이 필요해질 때만 S3 호환 저장소를 검토한다.

## 기존 암호화 파일 경로

현재 파일 adapter는 승인된 JSON 캡처를 AES-256-GCM으로 암호화한다. keyring은 배포가 보호 파일로
주입하며 DB나 브라우저로 전달하지 않는다. reference는 `capture:<uuid>`이고 호스트 경로가 아니다.
읽기와 삭제에는 batch와 Provider 경계가 모두 일치해야 하며 보존 기한 전 삭제와 기한 후 replay를
거부한다.

`--sweep-expired-captures`는 `deleted_at IS NULL`인 만료 메타데이터를 최대 1,000개까지 읽고 artifact를
물리 삭제한 뒤 삭제 시각을 표시한다. 이미 없는 파일도 성공적인 멱등 정리로 표시하며, 항목별 실패는
다른 항목을 막지 않지만 명령 전체는 non-zero로 종료되어 운영자가 다시 실행할 수 있다. DB는 감사용
checksum·parser version·보존기한과 삭제 시각을 남기고 캡처 본문은 보존하지 않는다.

브라우저 Connector 수신은 파일과 DB 사이의 부분 실패를 숨기지 않는다. Backend는 sequence별
`pending` receipt와 `import_capture_artifacts` 메타데이터를 먼저 같은 DB transaction에 기록한 뒤
결정적인 `capture:<uuid>` 위치에 암호화 파일을 쓴다. 성공하면 ImportItem·Fulfillment intent·누적
item/byte·`committed` receipt를 한 transaction으로 확정한다. 파일 쓰기나 프로세스가 중단되면 같은
operation·sequence·checksum 재전송이 기존 예약을 이어 쓰며 새 artifact나 Item을 중복 생성하지 않는다.
