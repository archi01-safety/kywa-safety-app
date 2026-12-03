# 2026년 12월 3일 기관별 오리건 이전

기존 Render 직접 주소와 Netlify 안내 주소는 계속 사용한다. Netlify는 같은 기관의 별도 오리건 서비스로 이동한다. 두 서버는 같은 운영 시트와 사진을 사용하며 로그인 세션과 작성 중 초안은 서버별로 관리한다.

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
