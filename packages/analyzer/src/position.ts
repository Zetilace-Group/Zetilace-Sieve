export interface SourcePosition {
  /** 1-based line number. */
  line: number;
  /** 1-based UTF-16 column number. */
  column: number;
}

export interface LineIndex {
  readonly lineStarts: readonly number[];
}

/**
 * Precomputes line start offsets (UTF-16 code unit indices) for a source file
 * so parser offsets can be mapped to stable 1-based line/column positions.
 */
export function createLineIndex(sourceText: string): LineIndex {
  const lineStarts: number[] = [0];
  for (let index = 0; index < sourceText.length; index += 1) {
    if (sourceText.charCodeAt(index) === 10) {
      lineStarts.push(index + 1);
    }
  }
  return { lineStarts };
}

export function positionAt(lineIndex: LineIndex, offset: number): SourcePosition {
  const { lineStarts } = lineIndex;
  const clamped = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const start = lineStarts[middle] ?? 0;
    if (start <= clamped) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const lineStart = lineStarts[low] ?? 0;
  return { line: low + 1, column: clamped - lineStart + 1 };
}
