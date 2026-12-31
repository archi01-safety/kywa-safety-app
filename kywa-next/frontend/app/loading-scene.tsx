import {
  BadgeCheck, Bookmark, BookOpen, CalendarDays, ChartColumnIncreasing, ClipboardList,
  ClipboardPenLine, Columns2, Crop, DoorClosed, FilePenLine, FolderDown, FolderOpen,
  FolderSearch, Grid2X2, Hourglass, Image as PhotoFrame, Images, Inbox, ListChecks,
  NotebookText, PanelTop, PanelsTopLeft, ScanLine, Sheet, SlidersHorizontal, Tags,
} from "lucide-react";

const scenes = {
  initial: PanelTop, login: BadgeCheck, extend: Hourglass, logout: DoorClosed,
  upload: Images, rotate: Crop, blur: ScanLine, photo: PhotoFrame,
  analyze: ScanLine, criteria: Grid2X2, submit: Inbox, list: FolderSearch,
  overview: ChartColumnIncreasing, plan: CalendarDays, reassess: ClipboardList,
  adjust: SlidersHorizontal, action: ClipboardPenLine, state: Tags,
  queue: FolderOpen, law: Bookmark, summary: FilePenLine, compare: Columns2,
  layout: PanelsTopLeft, excel: Sheet, pdf: BookOpen, hwpx: NotebookText,
  download: FolderDown, other: ListChecks,
};

type Scene = keyof typeof scenes;
const messages: Record<string, Scene> = {
  "로그인 중": "login", "비밀번호를 확인하고 있습니다": "login",
  "로그인 시간을 연장하고 있습니다": "extend", "로그아웃 중": "logout",
  "사진을 안전하게 처리하고 있습니다": "upload", "사진을 준비하고 있습니다": "upload",
  "사진을 회전하고 있습니다": "rotate", "사진 속 얼굴을 찾아 블러 처리하고 있습니다": "blur",
  "처리한 사진과 현장 내용을 분석하고 있습니다": "analyze", "AI가 현장 위험요인을 분석하고 있습니다": "analyze",
  "선택한 현장 조건을 반영하고 있습니다": "criteria", "현재 KYWA 기준을 적용하고 있습니다": "criteria",
  "선택한 평가를 제출하고 있습니다": "submit", "평가 목록을 불러오는 중입니다": "list",
  "안전 현황 그래프를 불러오는 중입니다": "overview", "조치계획을 저장하고 있습니다": "plan",
  "개선조치의 위험도를 재평가하고 있습니다": "reassess", "확인한 조건으로 재평가를 정리하고 있습니다": "adjust",
  "개선조치 기록을 저장하고 있습니다": "action", "평가 상태를 변경하고 있습니다": "state",
  "보고서 생성 대기 중": "queue", "보고서를 만들고 있습니다": "queue",
  "관련 법령의 조문과 시행일을 확인 중": "law", "총평과 세부 내용 요약 중": "summary",
  "요약 수정 및 재검증 중": "compare", "총평과 원본 기록 대조 중": "compare",
  "집계와 사진을 보고서 서식에 배치 중": "layout", "상세 내역과 사진을 Excel에 배치 중": "excel",
  "편집 가능한 한글 문서 생성 중": "hwpx", "PDF 문서 생성 중": "pdf",
  "XLSX 보고서를 만들고 있습니다": "excel", "PDF 보고서를 만들고 있습니다": "pdf",
  "HWPX 보고서를 만들고 있습니다": "hwpx", "파일을 내려받고 있습니다": "download",
};

export function sceneFor(message: string): Scene {
  if (/^사진 .*속 얼굴/.test(message)) return "blur";
  if (/^사진 [0-9]+을 준비/.test(message)) return "upload";
  if (/^사진 \d+\/\d+을 준비/.test(message)) return "upload";
  if (/^사진 \d+\/\d+의 얼굴/.test(message)) return "blur";
  return messages[message] ?? "other";
}

export function LoadingScene({ scene, compact = false }: { scene: Scene; compact?: boolean }) {
  const Icon = scenes[scene];
  return <span key={scene} aria-hidden="true" data-loading-scene={scene}
    className={`loading-scene${compact ? " loading-scene-compact" : ""}`}>
    <Icon strokeWidth={1.7} />
    <span className="loading-scene-lines"><i /><i /><i /></span>
  </span>;
}
