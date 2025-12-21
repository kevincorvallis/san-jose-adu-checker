import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'San Jose ADU Checker',
  description: 'Verify ADU requirements for San Jose residential properties',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
