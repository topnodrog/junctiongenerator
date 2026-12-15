import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };

export function preview(post?: string) {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between",
      padding: "68px 80px", color: "#14243c", background: "#f1f5fc", fontFamily: "sans-serif", fontWeight: 700 }}>
      <div style={{ display: "flex", alignItems: "center", fontSize: 40, letterSpacing: -1 }}>
        <svg width="64" height="64" style={{ marginRight: 18 }} viewBox="0 0 40 40">
  <rect width="40" height="40" rx="11" fill="#254edb"/>
  <path d="M7 11h3c8 0 7 18 16 18h7M7 29h3c8 0 7-18 16-18h7" fill="none" stroke="#fff" strokeWidth="4.6"/>
  <circle cx="20" cy="20" r="4.2" fill="#c6f899"/>
</svg>
        Junction Generator
      </div>
      {post ? <div style={{ fontSize: 65, letterSpacing: -2, lineHeight: 1.11 }}>{post}</div> :
        <div style={{ display: "flex", flexDirection: "column", fontSize: 106, lineHeight: 1.04, letterSpacing: -5 }}>
          <div>Search your docs.</div>
          <div style={{ color: "#2149d8" }}>Keep them local.</div>
        </div>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
        <span style={{ background: "#cdf6a9", padding: "8px 16px" }}>{post ? "Field notes" : "Open-source developer tools"}</span>
        <span>junctiongenerator.net</span>
      </div>
    </div>, size);
}
