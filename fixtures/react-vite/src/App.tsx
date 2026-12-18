import { Suspense, lazy } from "react";
// Type-only import: `dayjs` must be recorded as type-only usage, never runtime.
import type { Dayjs } from "dayjs";
import clsx from "clsx";
import { formatLabel } from "@/lib/format";
import logoUrl from "./assets/logo.svg";
import "./App.css";

// React.lazy with a static dynamic import argument.
const LazyPanel = lazy(() => import("./components/LazyPanel"));

const startedAt: Dayjs | null = null;

export default function App() {
  return (
    <main className={clsx("app", startedAt && "app--started")}>
      <img src={logoUrl} alt="Zetilace Sieve" width={24} height={24} />
      <h1>{formatLabel("React Vite Fixture")}</h1>
      <Suspense fallback={<p>Loading panel…</p>}>
        <LazyPanel />
      </Suspense>
    </main>
  );
}
