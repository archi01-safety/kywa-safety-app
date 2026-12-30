import type { Metadata } from 'next';
import { brandVariables, themeStorageKey } from './brand';
import './globals.css';
import './themes.css';
import './premium.css';
import './workspace.css';
import './focus.css';
import './kywa-list.css';
export const metadata: Metadata = { title: "안전관리 | AI 위험성평가", description: "현장의 발견을 안전한 변화로. 위험성평가 시스템." };
const initializeTheme = `try{var t=localStorage.getItem(${JSON.stringify(themeStorageKey)});document.documentElement.dataset.theme=t==='light'?'light':'dark'}catch(e){document.documentElement.dataset.theme='dark'}`;
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ko" data-theme="dark" style={brandVariables} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: initializeTheme }}/></head><body>{children}</body></html>;
}
