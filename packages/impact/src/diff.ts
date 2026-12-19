import { compareText } from "@zetilace/sieve-graph";

import type { ApiCallSignature, ApiSurfaceChange, ApiSymbol, PackageApiSurface } from "./types.js";

const CALLABLE_KINDS = new Set<ApiSymbol["kind"]>(["function", "method", "class"]);

function signatureTypesKey(signature: ApiCallSignature): string {
  return JSON.stringify({
    parameters: signature.parameters.map((parameter) => ({
      type: parameter.type,
      optional: parameter.optional,
      rest: parameter.rest,
    })),
    returnType: signature.returnType,
    typeParameters: signature.typeParameters,
  });
}

function signatureArityKey(signature: ApiCallSignature): string {
  return JSON.stringify(
    signature.parameters.map((parameter) => ({
      optional: parameter.optional,
      rest: parameter.rest,
    })),
  );
}

function classifyCallableChange(
  from: ApiSymbol,
  to: ApiSymbol,
): ApiSurfaceChange["changeKind"] | undefined {
  if (from.callSignatures.length !== to.callSignatures.length) {
    return "SIGNATURE_CHANGED";
  }
  let typesChanged = false;
  for (let index = 0; index < from.callSignatures.length; index += 1) {
    const fromSignature = from.callSignatures[index];
    const toSignature = to.callSignatures[index];
    if (fromSignature === undefined || toSignature === undefined) {
      return "SIGNATURE_CHANGED";
    }
    if (fromSignature.parameters.length !== toSignature.parameters.length) {
      return "SIGNATURE_CHANGED";
    }
    if (signatureArityKey(fromSignature) !== signatureArityKey(toSignature)) {
      return "SIGNATURE_CHANGED";
    }
    if (signatureTypesKey(fromSignature) !== signatureTypesKey(toSignature)) {
      typesChanged = true;
    }
  }
  if (from.shape !== to.shape) {
    typesChanged = true;
  }
  return typesChanged ? "TYPE_INCOMPATIBLE" : undefined;
}

function classifySymbolChange(
  from: ApiSymbol,
  to: ApiSymbol,
): ApiSurfaceChange["changeKind"] | undefined {
  if (from.kind !== to.kind) {
    return "TYPE_INCOMPATIBLE";
  }
  if (CALLABLE_KINDS.has(from.kind)) {
    return classifyCallableChange(from, to);
  }
  return from.shape === to.shape ? undefined : "TYPE_INCOMPATIBLE";
}

/**
 * Deterministically diffs two public API surfaces. Only symbols present in the
 * union are considered; unchanged symbols produce no entries. Member changes of
 * an added/removed class are collapsed into the parent class record.
 */
export function diffApiSurfaces(
  from: PackageApiSurface,
  to: PackageApiSurface,
): ApiSurfaceChange[] {
  const fromNames = Object.keys(from.symbols);
  const toNames = Object.keys(to.symbols);
  const fromSet = new Set(fromNames);
  const toSet = new Set(toNames);
  const allSymbols = [...new Set([...fromNames, ...toNames])].sort(compareText);

  const removedTopLevel = new Set<string>();
  const addedClasses = new Set<string>();
  for (const symbol of fromNames) {
    if (!toSet.has(symbol) && !symbol.includes(".")) {
      removedTopLevel.add(symbol);
    }
  }
  for (const symbol of toNames) {
    if (!fromSet.has(symbol) && !symbol.includes(".")) {
      const descriptor = to.symbols[symbol];
      if (descriptor?.kind === "class") {
        addedClasses.add(symbol);
      }
    }
  }

  const changes: ApiSurfaceChange[] = [];
  for (const symbol of allSymbols) {
    const fromSymbol = from.symbols[symbol];
    const toSymbol = to.symbols[symbol];
    const dotIndex = symbol.indexOf(".");
    const parent = dotIndex === -1 ? undefined : symbol.slice(0, dotIndex);

    if (parent !== undefined && removedTopLevel.has(parent) && toSymbol === undefined) {
      continue;
    }
    if (parent !== undefined && addedClasses.has(parent) && fromSymbol === undefined) {
      continue;
    }

    if (fromSymbol !== undefined && toSymbol === undefined) {
      changes.push({ symbol, kind: fromSymbol.kind, changeKind: "REMOVED" });
      continue;
    }
    if (fromSymbol === undefined && toSymbol !== undefined) {
      changes.push({ symbol, kind: toSymbol.kind, changeKind: "ADDED" });
      continue;
    }
    if (fromSymbol === undefined || toSymbol === undefined) {
      continue;
    }
    const changeKind = classifySymbolChange(fromSymbol, toSymbol);
    if (changeKind !== undefined) {
      changes.push({ symbol, kind: toSymbol.kind, changeKind });
    }
  }
  return changes;
}
