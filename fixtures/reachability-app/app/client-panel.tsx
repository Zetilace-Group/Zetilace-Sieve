"use client";

import { formatReport } from "safe-wrapper";

export function ClientPanel() {
  const label = formatReport("client");
  return <section>{label}</section>;
}
