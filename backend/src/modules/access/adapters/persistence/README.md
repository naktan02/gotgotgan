# 회원 권한 저장소

[PostgresAccessStore](postgres-access-store.ts)는 회원·초기 설정·역할 변경과 감사를 처리한다.
호출자는 [회원 모듈](../../index.ts)의 공개 계약만 사용한다.

[내부 구현](postgres-access-store/)은 회원 행 변환과 생성, 역할·전역 소유자 반영, 감사 기록으로 나뉜다.
SQL과 DB 행 형식은 여기에 둔다. 조립 코드가 연결 풀을 주입하고 준비·종료와 회수를 맡는다.
