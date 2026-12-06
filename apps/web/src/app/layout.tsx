import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import "./globals.css";
import { DayPartClock, Ripples, WeatherClock } from "@/components/ui/motion";
import { PreviewBar } from "@/components/dev/PreviewBar";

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
// Time of day too (morning until noon, day until 7 pm, then night), for the night sky and the cat.
// ?time=morning|day|night previews it.
const themeScript = `try{var t=localStorage.getItem("pawket-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}
try{var q=new URLSearchParams(location.search).get("time")||sessionStorage.getItem("pawket-preview-time"),h=new Date().getHours();document.documentElement.dataset.daypart=q==="morning"||q==="day"||q==="night"?q:h>=5&&h<12?"morning":h>=12&&h<19?"day":"night";
var w=new URLSearchParams(location.search).get("weather")||sessionStorage.getItem("pawket-preview-weather")||sessionStorage.getItem("pawket-weather-now");if(w==="clear"||w==="rain"||w==="snow")document.documentElement.dataset.weather=w}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${poppins.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">
        {children}
        <Ripples />
        <DayPartClock />
        <WeatherClock />
        {/* design review only: hidden in production unless ?preview=1 */}
        <PreviewBar />
      </body>
    </html>
  );
}
