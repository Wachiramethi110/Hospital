/**
 * @file frontend/src/app/layout.tsx
 * @description โครงหน้าหลัก (Root Layout) ของระบบจัดการหลังบ้าน Next.js 15
 *   กำหนดภาษาไทย, Metadata, ฟอนต์ และสคริปต์โหลดธีมมืด/สว่างทันทีเพื่อกันจอกระพริบ
 */

import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Kalasin Hospital • LINE OA Console',
  description: 'ศูนย์ควบคุมระบบแชทบอท LINE OA อัจฉริยะ 24 ชม. โรงพยาบาลกาฬสินธุ์',
};

const themeInitScript = `
(function() {
  try {
    var saved = localStorage.getItem('klsh_theme');
    var isDark = saved ? saved === 'dark' : true;
    if (isDark) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
