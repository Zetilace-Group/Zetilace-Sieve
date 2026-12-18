/* @flow */
// Flow exact object type: oxc-parser rejects this syntax, triggering the @babel/parser fallback.

export type PlatformLabel = {|
  name: string,
  native: boolean,
|};

export function formatPlatform(label: PlatformLabel): string {
  return label.native ? `${label.name}:native` : `${label.name}:web`;
}
