# 오리건 운영 주소와 검증 기록

## 2026년 12월 3일 · 기관당 운영 서버 한 대

안내 주소와 기존 QR을 열면 Netlify가 같은 기관의 기존 Render 주소에서 서버 상태를 확인하고 그 주소의 업무 화면으로 이동한다. 기관별 업무 서비스는 오리건 한 대다.

| 기관 | 안내·QR 주소 | 운영 Render 주소 | 검증한 실등록 평가 | PDF 쪽수 | 대조한 사진 |
|---|---|---|---:|---:|---:|
| KYWA | [안내 페이지](https://kywa-safety.netlify.app/) | [업무 화면](https://kywa-safety.onrender.com/#inspect) | 1 | 2 | 1 |
| AYF | [안내 페이지](https://ayf-safety.netlify.app/) | [업무 화면](https://ayf-safety.onrender.com/#inspect) | 8 | 5 | 8 |
| FoWI | [안내 페이지](https://fowi-safety.netlify.app/) | [업무 화면](https://fowi-safety.onrender.com/#inspect) | 2 | 2 | 2 |
| KHIDI | [안내 페이지](https://khidi-safety.netlify.app/) | [업무 화면](https://khidi-safety.onrender.com/#inspect) | 5 | 4 | 5 |
| KNPS | [안내 페이지](https://knps-safety.netlify.app/) | [업무 화면](https://knps-safety.onrender.com/#inspect) | 1 | 2 | 1 |
| KNF | [안내 페이지](https://knf-safety.netlify.app/) | [업무 화면](https://knf-safety.onrender.com/#inspect) | 1 | 2 | 1 |
| KOHI | [안내 페이지](https://kohi-safety.netlify.app/) | [업무 화면](https://kohi-safety.onrender.com/#inspect) | 1 | 2 | 1 |
| CAYF | [안내 페이지](https://cayf-safety.netlify.app/) | [업무 화면](https://cayf-safety.onrender.com/#inspect) | 1 | 2 | 1 |

브라우저에서 안내 주소 접속, 상태 응답, 업무 화면 이동, 담당자 로그인, 결과보고서의 PDF 다운로드 버튼을 순서대로 검사했다. 다운로드한 실등록 평가 20건의 PDF 21쪽을 모두 렌더링하고 붙임 사진 20장을 운영 기록과 대조했다. 각 기관의 검증 후 보조 서비스를 삭제하고 해당 호스트의 Render 응답 404 no-server와 기존 주소의 정상 응답을 확인했다.

기존 QR이 담고 있는 Netlify 주소는 그대로다. 이번 검사는 기관별 주소에서 시작했다. 배포된 인쇄물 원본은 확보하지 못해 인쇄 상태와 개별 QR 판독은 이번 검증에서 확인할 수 없었다.

## 운영과 복구

- Render는 기관별 기존 서비스에만 해당 기관 버전을 배포한다. 기존 Google Sheets·Drive와 인증 설정을 사용한다.
- 안내 화면의 준비 요청, 자동 이동, 직접 접속 링크를 같은 운영 호스트로 유지한다. Netlify 복구는 기관별 정적 태그 v0.3.0 또는 같은 호스트를 가리키는 이후 버전으로 한다.
- Netlify 장애 시 표의 운영 Render 주소로 직접 접속할 수 있다. Render 장애 시에는 해당 운영 서비스의 정상 배포로 복구한다.
- 배포 ID와 이전 보조 서버 이력은 기관별 릴리스 JSON의 netlify_entry와 retired_parallel_deployment에 보관한다. 운영 자료가 담긴 PDF는 업무 PC의 비공개 검증 폴더에 보관한다.

### 한국보건산업진흥원 보고서 사진 처리

이전 보고서 처리 버전에서 사진 5장(최대 5,712 × 4,284화소)을 내려받는 중 무료 인스턴스의 메모리 한도 512MB를 초과했다. KHIDI v1.3.1은 JPEG를 보고서 크기에 맞게 먼저 디코딩하고 회전 정보를 적용한다. 원본 사진은 Drive에 보관한다. 운영 보고서 4쪽의 사진 5장을 원본에서 같은 방식으로 축소한 결과와 대조했다. 복구할 때는 동일 평가로 다운로드를 확인한다.

## 이전 전환 당시 기록


두 서버를 함께 운영했던 당시에는 기존 Render 직접 주소와 Netlify 안내 주소를 계속 사용했고, Netlify는 같은 기관의 별도 오리건 서비스로 이동했다. 두 서버는 같은 운영 시트와 사진을 사용했고 로그인 세션과 작성 중 초안은 서버별로 관리했다.

| 기관 | 기존 주소 | 기존 안내·QR 주소 | PDF 확인 건수 | PDF 쪽수 | 대조한 사진 | 한국시간 |
|---|---|---|---:|---:|---:|---|
| KYWA | [직접 접속](https://kywa-safety.onrender.com/#reports) | [안내 페이지](https://kywa-safety.netlify.app/) | 1 | 2 | 1 | 14:01 |
| FoWI | [직접 접속](https://fowi-safety.onrender.com/#reports) | [안내 페이지](https://fowi-safety.netlify.app/) | 2 | 2 | 2 | 14:10 |
| KHIDI | [직접 접속](https://khidi-safety.onrender.com/#reports) | [안내 페이지](https://khidi-safety.netlify.app/) | 5 | 4 | 5 | 14:19 |
| KNPS | [직접 접속](https://knps-safety.onrender.com/#reports) | [안내 페이지](https://knps-safety.netlify.app/) | 1 | 2 | 1 | 14:27 |
| KNF | [직접 접속](https://knf-safety.onrender.com/#reports) | [안내 페이지](https://knf-safety.netlify.app/) | 1 | 2 | 1 | 14:34 |
| KOHI | [직접 접속](https://kohi-safety.onrender.com/#reports) | [안내 페이지](https://kohi-safety.netlify.app/) | 1 | 2 | 1 | 14:40 |
| CAYF | [직접 접속](https://cayf-safety.onrender.com/#reports) | [안내 페이지](https://cayf-safety.netlify.app/) | 1 | 2 | 1 | 14:46 |

기관별 기존 관리자 계정으로 실제 등록 자료를 시설·날짜로 골라, 이전 전과 같은 기록인지 대조했다. 두 오리건 주소에서 각각 서버가 생성한 PDF를 내려받아 모든 쪽을 열고 붙임의 장소·점수와 해당 기록의 사진을 확인했다. 게시된 Netlify 주소에서 오리건으로 자동 이동하는 것도 확인했다. 배포된 QR 이미지 원본은 제공되지 않아 QR에 사용한 접속 주소를 기준으로 검증했다. 실자료 PDF와 사진은 비공개 업무 PC에서만 보관한다.

## 다시 배포하거나 복구할 때

- 기관별 배포 ID, 소스 커밋, Render 서비스 ID, Netlify 게시 ID는 해당 기관의 릴리스 JSON에 있다. 직접 주소는 `deployment`, QR이 사용하는 서비스는 `parallel_deployment`에서 찾는다.
- 업무 앱을 업데이트할 때 두 서버에 같은 기관 버전을 수동 배포한다. 시트·Drive와 환경 그룹을 공유하므로 한 서비스의 복구를 위해 그룹이나 운영 자료를 삭제하지 않는다.
- 직접 주소 배포가 실패하면 기존 Netlify·QR로 업무를 계속할 수 있다. 안내 경로만 실패하면 직접 주소로 접속하고 Netlify에서 같은 기관의 마지막 정상 배포를 선택한다. 복구 뒤 실등록 PDF를 다시 받는다.
