import type { Metadata } from "next";
import { SiteFooter } from "@/components/site-footer";
import "./styles.css";

export const metadata: Metadata = {
  title: "CompassAi | Conversation intelligence for growing teams",
  description: "Transcribe sales calls, surface missed opportunities, and coach your team with CompassAi."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
