# 외부 실행 패키지

`traceforge-runner-sdk-0.1.0.tgz`는 TraceForge Runner Kit이 배포한 `@traceforge/runner-sdk`의 고정 버전이다.
곳곳간은 정확한 파일 의존성으로 설치한다. 다른 저장소나 TraceForge Studio가 필요하지 않다.

1. 교체할 때는 새 버전의 파일을 추가하고 의존성과 잠금 파일의 무결성 값을 함께 바꾼다. 같은 버전의 파일을 덮어쓰지 않는다.
2. [구조 검사와 서버 검사](../README.md)를 실행한다.
3. 허용된 환경에서 버전이 맞는 Runner와 Pack으로 [외부 상세 확인](../docs/operations/worker-runtime.md)을 반복한다.
