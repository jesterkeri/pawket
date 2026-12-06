import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import "./globals.css";
import { Ripples } from "@/components/ui/motion";

const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: { default: "Pawket", template: "%s · Pawket" },
  description: "Every penny, with purpose. Financial harmony, in your Pawket: every payment gets a job, and you always know what you can safely spend.",
  applicationName: "Pawket",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

// Appearance (light / dark / system) is kept in localStorage and applied before first paint.
const themeScript = `try{var t=localStorage.getItem("pawket-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${poppins.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">
        {children}
        <Ripples />
      </body>
    </html>
  );
}
