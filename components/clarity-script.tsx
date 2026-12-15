import Script from "next/script";
import { headers } from "next/headers";

import { clarityProjectId } from "@/lib/clarity";

/** Official Clarity bootstrap. The id is already checked as `[a-z0-9]+`. */
export async function ClarityScript() {
  const projectId = clarityProjectId();

  if (!projectId) return null;
  // The nonce proxy.ts minted for this document: without it the CSP blocks the tag.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <Script id="microsoft-clarity" nonce={nonce} strategy="afterInteractive">
      {`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${projectId}");`}
    </Script>
  );
}
