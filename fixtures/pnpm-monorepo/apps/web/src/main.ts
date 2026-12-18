import { formatDuration, formatLabel } from "@fixture/shared";
import ms from "ms";

const bootedAt = Date.now();

export function describeBoot(uptimeMs: number): string {
  const sinceBoot = ms(Date.now() - bootedAt);
  return `${formatLabel("@fixture/web")} ready after ${formatDuration(uptimeMs)} (boot took ${sinceBoot})`;
}
