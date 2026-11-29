import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";
import "./sdk-styles.css";

// Standalone QueryClient. The Muse space SDK's shared client used
// retry-only-when-retrySafe (the server never marks errors retrySafe, so in
// practice nothing retried), staleTime 30s and no refetch on window focus —
// those same defaults are set here so behaviour is unchanged.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// Keep BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div: the vendored SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` for safe-area insets, viewport
// sizing and bottom padding.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
