import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "台股外資籌碼監測中心", description: "每日追蹤外資現貨、台指期貨未平倉、借券賣出與融券變化。" };
export default function RootLayout({children}:{children:React.ReactNode}) { return <html lang="zh-Hant"><body>{children}</body></html>; }
