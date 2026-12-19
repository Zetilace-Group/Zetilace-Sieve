/**
 * Warm Editorial Minimalism styles for standalone offline reports.
 * Source of truth: `docs/DESIGN_SYSTEM.md`.
 *
 * Zero external fonts, scripts, images, or CDN links. No shadows or gradients.
 */
export const REPORT_CSS = `
:root,
[data-theme="light"] {
  --bg-page: #FAF9F5;
  --bg-surface: #F3F0EA;
  --ink-primary: #191919;
  --ink-secondary: #5C5A55;
  --accent: #D97757;
  --border-hairline: #E5E0D8;
  --ink-on-accent: #FAF9F5;
  --status-used: #2E5A44;
  --status-warn: #9A5B25;
  --status-critical: #B4412D;
  --status-muted: #5C5A55;
}

[data-theme="dark"] {
  --bg-page: #141413;
  --bg-surface: #1E1D1B;
  --ink-primary: #FAF9F5;
  --ink-secondary: #B5AFA6;
  --accent: #D97757;
  --border-hairline: #2E2C28;
  --ink-on-accent: #141413;
  --status-used: #6FA88A;
  --status-warn: #DF9E5E;
  --status-critical: #E07058;
  --status-muted: #9E9890;
}

:root {
  --font-display: "Instrument Serif", "Newsreader", Georgia, "Times New Roman", serif;
  --font-sans: "Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

* {
  box-sizing: border-box;
}

html {
  background: var(--bg-page);
  color: var(--ink-primary);
  color-scheme: light dark;
}

body {
  margin: 0;
  background: var(--bg-page);
  color: var(--ink-primary);
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}

::selection {
  background: var(--accent);
  color: var(--ink-on-accent);
}

button,
input,
select {
  font: inherit;
}

button:focus-visible,
input:focus-visible,
select:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.page {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  padding: 40px clamp(18px, 4vw, 56px) 64px;
}

.mono {
  font-family: var(--font-mono);
  font-size: 0.74rem;
  letter-spacing: -0.01em;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.subsection-title {
  margin: 22px 0 0;
  font-family: var(--font-display);
  font-size: 1.12rem;
  letter-spacing: -0.01em;
}

.masthead {
  border-bottom: 1px solid var(--ink-primary);
  padding-bottom: 24px;
}

.masthead-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.brand {
  display: flex;
  align-items: flex-start;
  gap: 18px;
}

.mark {
  flex: none;
  color: var(--ink-primary);
}

.eyebrow {
  margin: 0 0 8px;
  font-family: var(--font-mono);
  font-size: 0.67rem;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

h1,
h2,
h3,
h4 {
  font-family: var(--font-display);
  font-weight: 400;
  letter-spacing: -0.02em;
}

h1 {
  margin: 0;
  font-size: clamp(2.2rem, 5vw, 3.5rem);
  line-height: 0.95;
}

.report-title {
  margin: 10px 0 0;
  font-family: var(--font-display);
  font-size: clamp(1.25rem, 2.5vw, 1.7rem);
  line-height: 1.15;
  letter-spacing: -0.015em;
  color: var(--ink-secondary);
}

.theme-toggle {
  flex: none;
  border: 1px solid var(--border-hairline);
  border-radius: 0;
  background: var(--bg-surface);
  color: var(--ink-primary);
  padding: 8px 12px;
  font-family: var(--font-mono);
  font-size: 0.66rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;
}

.theme-toggle:hover {
  border-color: var(--ink-primary);
}

.meta-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 18px;
  margin-top: 22px;
  font-family: var(--font-mono);
  font-size: 0.67rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.meta-strip strong {
  color: var(--ink-primary);
  font-weight: 500;
}

.badge {
  display: inline-block;
  border: 1px solid var(--border-hairline);
  padding: 2px 7px;
  color: var(--ink-primary);
}

.badge--offline {
  border-color: var(--accent);
  color: var(--accent);
}

.report-section {
  margin-top: 44px;
}

.section-head {
  display: flex;
  align-items: baseline;
  gap: 14px;
  margin: 0 0 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--ink-primary);
}

.section-index {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: var(--accent);
}

.section-head h2 {
  margin: 0;
  font-size: clamp(1.55rem, 3vw, 2.1rem);
  line-height: 1.05;
}

.section-note {
  max-width: 76ch;
  margin: 0 0 16px;
  color: var(--ink-secondary);
  font-size: 0.84rem;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(126px, 1fr));
  margin: 0;
  border-top: 1px solid var(--border-hairline);
  border-left: 1px solid var(--border-hairline);
}

.kpi-card {
  border-right: 1px solid var(--border-hairline);
  border-bottom: 1px solid var(--border-hairline);
  padding: 15px 15px 13px;
  background: var(--bg-page);
  break-inside: avoid;
}

.kpi-label {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 0.64rem;
  font-weight: 500;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.kpi-value {
  margin: 8px 0 4px;
  font-family: var(--font-display);
  font-size: 2.15rem;
  line-height: 1;
  letter-spacing: -0.02em;
}

.kpi-note {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 0.59rem;
  line-height: 1.4;
  color: var(--ink-secondary);
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin-bottom: 16px;
}

.control-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.controls label {
  font-family: var(--font-mono);
  font-size: 0.63rem;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.controls input[type="search"],
.controls select {
  min-height: 34px;
  border: 1px solid var(--border-hairline);
  border-radius: 0;
  background: var(--bg-page);
  color: var(--ink-primary);
  padding: 6px 9px;
  font-family: var(--font-sans);
  font-size: 0.8rem;
}

.controls input[type="search"] {
  min-width: 230px;
  flex: 1 1 240px;
  max-width: 340px;
}

.controls .control-button {
  min-height: 34px;
  border: 1px solid var(--border-hairline);
  border-radius: 0;
  background: var(--bg-surface);
  color: var(--ink-primary);
  padding: 6px 10px;
  font-family: var(--font-mono);
  font-size: 0.63rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  cursor: pointer;
}

.controls .control-button:hover {
  border-color: var(--ink-primary);
}

.control-count {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 0.65rem;
  color: var(--ink-secondary);
}

.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border-hairline);
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}

thead th {
  padding: 10px 12px;
  border-bottom: 1px solid var(--ink-primary);
  background: var(--bg-surface);
  color: var(--ink-secondary);
  font-family: var(--font-mono);
  font-size: 0.6rem;
  font-weight: 500;
  letter-spacing: 0.07em;
  text-align: left;
  text-transform: uppercase;
  white-space: nowrap;
}

tbody td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-hairline);
  vertical-align: top;
}

tbody tr:last-child td {
  border-bottom: 0;
}

.package-name {
  font-family: var(--font-mono);
  font-size: 0.76rem;
  overflow-wrap: anywhere;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cell-label {
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.status {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 0.61rem;
  letter-spacing: 0.04em;
  white-space: nowrap;
  border-bottom: 1px solid currentColor;
}

.status--used {
  color: var(--status-used);
}

.status--config {
  color: var(--ink-secondary);
}

.status--internal {
  color: var(--status-muted);
}

.status--unused {
  color: var(--status-warn);
}

.status--phantom {
  color: var(--status-critical);
}

.status--indeterminate {
  color: var(--status-warn);
}

.detail-row td {
  padding-top: 2px;
  padding-bottom: 10px;
  background: var(--bg-surface);
}

.proof-details summary {
  cursor: pointer;
  padding: 4px 0;
  font-family: var(--font-mono);
  font-size: 0.64rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.proof-details summary:hover {
  color: var(--ink-primary);
}

.details-content {
  display: block;
  padding: 8px 0 4px;
}

.proof-block {
  margin-top: 10px;
}

.proof-block h4 {
  margin: 0 0 6px;
  font-family: var(--font-mono);
  font-size: 0.59rem;
  font-weight: 500;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.evidence-list,
.path-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.evidence-list li {
  padding: 4px 0;
  border-top: 1px solid var(--border-hairline);
  font-size: 0.71rem;
  overflow-wrap: anywhere;
  break-inside: avoid;
}

.evidence-list li:first-child {
  border-top: 0;
}

.evidence-meta {
  color: var(--ink-secondary);
}

.path-list li {
  font-family: var(--font-mono);
  font-size: 0.68rem;
  overflow-wrap: anywhere;
}

.empty {
  margin: 0;
  padding: 14px 0;
  color: var(--ink-secondary);
  font-size: 0.8rem;
}

.ratio-svg {
  display: block;
  width: 100%;
  height: 20px;
  margin-bottom: 16px;
  border: 1px solid var(--border-hairline);
  background: var(--bg-page);
}

.ratio-legend {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px 22px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.79rem;
}

.ratio-legend li {
  display: flex;
  align-items: baseline;
  gap: 9px;
  padding-top: 8px;
  border-top: 1px solid var(--border-hairline);
}

.swatch {
  display: inline-block;
  flex: none;
  width: 11px;
  height: 11px;
  border: 1px solid var(--border-hairline);
}

.swatch--ink {
  background: #191919;
}

.swatch--accent {
  background: #D97757;
}

.swatch--hairline {
  background: #E5E0D8;
}

.ratio-value {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 0.67rem;
  color: var(--ink-secondary);
}

.metric-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 7px 18px;
  margin: 16px 0 0;
  color: var(--ink-secondary);
  font-family: var(--font-mono);
  font-size: 0.64rem;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.metric-strip strong {
  color: var(--ink-primary);
  font-weight: 500;
}

.severity {
  font-family: var(--font-mono);
  font-size: 0.61rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.severity--warning {
  color: var(--status-warn);
}

.severity--info {
  color: var(--ink-secondary);
}

.limits-list {
  margin: 16px 0 0;
  padding: 0 0 0 18px;
  color: var(--ink-secondary);
  font-size: 0.79rem;
}

.limits-list li {
  margin: 5px 0;
}

.proof-card {
  padding: 14px 0;
  border-top: 1px solid var(--border-hairline);
  break-inside: avoid;
}

.proof-card:last-child {
  border-bottom: 1px solid var(--border-hairline);
}

.proof-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 7px 12px;
}

.proof-status {
  font-family: var(--font-mono);
  font-size: 0.63rem;
  letter-spacing: 0.05em;
}

.proof-status--reachable {
  color: var(--status-critical);
}

.proof-status--unreachable {
  color: var(--status-used);
}

.proof-status--indeterminate {
  color: var(--status-warn);
}

.proof-card p {
  margin: 6px 0 0;
  font-size: 0.79rem;
}

.callchain {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  font-family: var(--font-mono);
  font-size: 0.68rem;
  overflow-wrap: anywhere;
}

.impact-card {
  padding: 14px 0;
  border-top: 1px solid var(--border-hairline);
  break-inside: avoid;
}

.impact-card:last-child {
  border-bottom: 1px solid var(--border-hairline);
}

.impact-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 7px 12px;
}

.impact-status {
  font-family: var(--font-mono);
  font-size: 0.63rem;
  letter-spacing: 0.05em;
}

.impact-status--removed {
  color: var(--status-critical);
}

.impact-status--signature {
  color: var(--status-warn);
}

.impact-status--type {
  color: var(--status-warn);
}

.impact-status--added {
  color: var(--status-used);
}

.impact-usage-label {
  display: block;
  margin: 10px 0 0;
}

.impact-usage-list {
  margin-top: 6px;
}

.impact-empty {
  margin: 8px 0 0;
  padding: 0;
}

.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 20px;
  margin-top: 54px;
  padding-top: 16px;
  border-top: 1px solid var(--ink-primary);
  color: var(--ink-secondary);
  font-size: 0.72rem;
}

.footer p {
  margin: 0;
}

[hidden] {
  display: none !important;
}

@media print {
  @page {
    margin: 16mm 14mm;
  }

  :root,
  [data-theme="light"],
  [data-theme="dark"] {
    --bg-page: #FAF9F5;
    --bg-surface: #F3F0EA;
    --ink-primary: #191919;
    --ink-secondary: #5C5A55;
    --accent: #D97757;
    --border-hairline: #E5E0D8;
    --ink-on-accent: #FAF9F5;
    --status-used: #2E5A44;
    --status-warn: #9A5B25;
    --status-critical: #B4412D;
    --status-muted: #5C5A55;
    color-scheme: light;
  }

  html,
  body {
    background: #FAF9F5 !important;
    color: #191919 !important;
  }

  .page {
    max-width: none;
    padding: 0;
  }

  .theme-toggle,
  .controls {
    display: none !important;
  }

  .kpi-card,
  .finding-row,
  .detail-row,
  .proof-details,
  .evidence-list li,
  .proof-card,
  .impact-card,
  .footer {
    break-inside: avoid;
  }

  details > summary {
    display: none;
  }

  details::details-content {
    display: block !important;
    content-visibility: visible !important;
  }

  details > .details-content {
    display: block !important;
  }

  tr[hidden] {
    display: table-row !important;
  }
}
`;
