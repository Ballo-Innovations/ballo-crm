"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

import { ErrorState, LoaderPill } from "@/components/shared/page-states";

// Swagger UI from a pinned build on unpkg (no npm dependency). It reads /openapi.json; the
// Authorize button takes an API key from the API keys tab and "Try it out" sends it as Bearer.
const SWAGGER = "https://unpkg.com/swagger-ui-dist@5.17.14";

interface SwaggerWindow {
  SwaggerUIBundle?: (opts: { url: string; domNode: HTMLElement; deepLinking: boolean }) => void;
}

export function ApiDocsTab() {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  const mount = () => {
    const bundle = (window as unknown as SwaggerWindow).SwaggerUIBundle;
    if (!bundle || !ref.current) return setState("error");
    bundle({ url: "/openapi.json", domNode: ref.current, deepLinking: false });
    setState("ready");
  };

  // Coming back to the tab: the script is already loaded and onLoad will not fire again.
  useEffect(() => {
    if ((window as unknown as SwaggerWindow).SwaggerUIBundle) mount();
  }, []);

  return (
    <section className="bg-card rounded-2xl p-4 sm:p-6">
      <p className="text-mute mb-3 text-sm">
        The REST API under <code>/api/v1</code>, generated from the same schemas the app validates
        with. Raw document:{" "}
        <a className="underline" href="/openapi.json">
          /openapi.json
        </a>
        . Press Authorize and paste an API key to try a request.
      </p>
      <link rel="stylesheet" href={`${SWAGGER}/swagger-ui.css`} />
      <Script
        src={`${SWAGGER}/swagger-ui-bundle.js`}
        onLoad={mount}
        onError={() => setState("error")}
      />
      {state === "loading" && <LoaderPill label="Loading the API docs" />}
      {state === "error" && (
        <ErrorState
          title="The API docs did not load"
          text="Check the connection and try again. The document is still at /openapi.json."
          onRetry={() => window.location.reload()}
        />
      )}
      <div ref={ref} data-testid="swagger-ui" className="overflow-x-auto" />
    </section>
  );
}
