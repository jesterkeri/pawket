"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

/* A real, scannable QR code drawn as one SVG path (qrcode-generator, MIT). Dark modules on white with
   a quiet zone, whatever the theme, because phone cameras read dark on light best. */
export function QR({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const { d, n } = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(value);
    q.make();
    const count = q.getModuleCount();
    let path = "";
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (q.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
    return { d: path, n: count };
  }, [value]);
  const pad = 3;
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`${-pad} ${-pad} ${n + pad * 2} ${n + pad * 2}`} className="block shrink-0 rounded-[18px] bg-white" shapeRendering="crispEdges">
      <path d={d} fill="#0b0b0c" />
    </svg>
  );
}
