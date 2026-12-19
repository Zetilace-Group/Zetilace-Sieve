import type { ImportKind, ProofStrength } from "@zetilace/sieve-graph";
import { compareText } from "@zetilace/sieve-graph";

export interface ExtractedReference {
  specifier: string;
  importKind: ImportKind;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  column: number;
  proof: ProofStrength;
  note?: string;
}

export function sortExtractedReferences(
  references: readonly ExtractedReference[],
): ExtractedReference[] {
  return [...references].sort((a, b) => {
    const byLine = a.line - b.line;
    if (byLine !== 0) {
      return byLine;
    }
    const byColumn = a.column - b.column;
    if (byColumn !== 0) {
      return byColumn;
    }
    const bySpecifier = compareText(a.specifier, b.specifier);
    if (bySpecifier !== 0) {
      return bySpecifier;
    }
    const byKind = compareText(a.importKind, b.importKind);
    if (byKind !== 0) {
      return byKind;
    }
    const byProof = compareText(a.proof, b.proof);
    if (byProof !== 0) {
      return byProof;
    }
    return compareText(a.note ?? "", b.note ?? "");
  });
}

export function referenceKey(reference: ExtractedReference): string {
  return [
    reference.line,
    reference.column,
    reference.specifier,
    reference.importKind,
    reference.proof,
    reference.note ?? "",
  ].join("\u0000");
}
