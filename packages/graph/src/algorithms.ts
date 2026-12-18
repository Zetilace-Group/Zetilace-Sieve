import { canonicalizeCycle, compareStringArrays, compareText, sortCycles } from "./schema/sort.js";

export interface CycleGraphEdge {
  from: string;
  to: string;
}

/**
 * Iterative Tarjan strongly-connected components.
 * Returns only components that can contain a cycle (size > 1 or self-loop).
 */
function findCycleCapableSccs(
  sortedNodes: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
  selfLoops: ReadonlySet<string>,
): string[][] {
  interface TarjanFrame {
    v: string;
    neighbors: readonly string[];
    index: number;
    parent: string | null;
  }

  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const components: string[][] = [];
  let nextIndex = 0;

  for (const root of sortedNodes) {
    if (indices.has(root)) {
      continue;
    }
    indices.set(root, nextIndex);
    lowlink.set(root, nextIndex);
    nextIndex += 1;
    tarjanStack.push(root);
    onStack.add(root);

    const callStack: TarjanFrame[] = [
      { v: root, neighbors: adjacency.get(root) ?? [], index: 0, parent: null },
    ];

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      if (!frame) {
        break;
      }
      if (frame.index < frame.neighbors.length) {
        const neighbor = frame.neighbors[frame.index];
        frame.index += 1;
        if (neighbor === undefined) {
          continue;
        }
        if (!indices.has(neighbor)) {
          indices.set(neighbor, nextIndex);
          lowlink.set(neighbor, nextIndex);
          nextIndex += 1;
          tarjanStack.push(neighbor);
          onStack.add(neighbor);
          callStack.push({
            v: neighbor,
            neighbors: adjacency.get(neighbor) ?? [],
            index: 0,
            parent: frame.v,
          });
        } else if (onStack.has(neighbor)) {
          const neighborIndex = indices.get(neighbor) ?? 0;
          const currentLow = lowlink.get(frame.v) ?? 0;
          if (neighborIndex < currentLow) {
            lowlink.set(frame.v, neighborIndex);
          }
        }
        continue;
      }

      callStack.pop();
      const parent = frame.parent;
      if (parent !== null) {
        const parentLow = lowlink.get(parent) ?? 0;
        const childLow = lowlink.get(frame.v) ?? 0;
        if (childLow < parentLow) {
          lowlink.set(parent, childLow);
        }
      }
      if ((lowlink.get(frame.v) ?? 0) === (indices.get(frame.v) ?? 0)) {
        const component: string[] = [];
        while (tarjanStack.length > 0) {
          const popped = tarjanStack.pop();
          if (popped === undefined) {
            break;
          }
          onStack.delete(popped);
          component.push(popped);
          if (popped === frame.v) {
            break;
          }
        }
        if (component.length > 1 || selfLoops.has(frame.v)) {
          component.sort(compareText);
          components.push(component);
        }
      }
    }
  }
  return components;
}

interface CircuitFrame {
  v: string;
  neighbors: readonly string[];
  index: number;
  found: boolean;
}

/**
 * Enumerates elementary directed cycles iteratively (Johnson-style blocked
 * sets over each strongly-connected component), capped at `maxCycles`.
 *
 * Each cycle is canonical: it starts at its lexicographically smallest node id
 * and lists each node once (the last node implicitly closes back to the first).
 */
export function detectCycles(
  nodes: readonly string[],
  edges: readonly CycleGraphEdge[],
  maxCycles = 256,
): string[][] {
  const limit = Math.max(0, Math.floor(maxCycles));
  if (limit === 0) {
    return [];
  }

  const nodeSet = new Set(nodes);
  const sortedNodes = [...nodeSet].sort(compareText);
  const adjacency = new Map<string, string[]>();
  for (const node of sortedNodes) {
    adjacency.set(node, []);
  }

  const selfLoops = new Set<string>();
  for (const edge of edges) {
    if (!nodeSet.has(edge.from) || !nodeSet.has(edge.to)) {
      continue;
    }
    if (edge.from === edge.to) {
      selfLoops.add(edge.from);
      continue;
    }
    adjacency.get(edge.from)?.push(edge.to);
  }
  for (const [node, neighbors] of adjacency) {
    adjacency.set(node, [...new Set(neighbors)].sort(compareText));
  }

  const cycles: string[][] = [];
  for (const node of [...selfLoops].sort(compareText)) {
    if (cycles.length >= limit) {
      break;
    }
    cycles.push([node]);
  }

  if (cycles.length >= limit) {
    return sortCycles(cycles);
  }

  const components = findCycleCapableSccs(sortedNodes, adjacency, selfLoops).sort(
    compareStringArrays,
  );

  for (const component of components) {
    if (component.length <= 1) {
      continue;
    }
    const componentSet = new Set(component);
    const order = new Map<string, number>();
    component.forEach((node, index) => {
      order.set(node, index);
    });

    for (
      let startIndex = 0;
      startIndex < component.length && cycles.length < limit;
      startIndex += 1
    ) {
      const start = component[startIndex];
      if (start === undefined) {
        continue;
      }

      const neighborsOf = (node: string): string[] => {
        const result: string[] = [];
        for (const neighbor of adjacency.get(node) ?? []) {
          if (neighbor === node || !componentSet.has(neighbor)) {
            continue;
          }
          const neighborOrder = order.get(neighbor);
          if (neighborOrder !== undefined && neighborOrder >= startIndex) {
            result.push(neighbor);
          }
        }
        return result;
      };

      const blocked = new Set<string>();
      const blockedBy = new Map<string, Set<string>>();
      const pathStack: string[] = [];
      const frames: CircuitFrame[] = [];

      const unblock = (node: string): void => {
        const pending = [node];
        while (pending.length > 0) {
          const current = pending.pop();
          if (current === undefined || !blocked.has(current)) {
            continue;
          }
          blocked.delete(current);
          const dependents = blockedBy.get(current);
          if (!dependents) {
            continue;
          }
          for (const dependent of [...dependents]) {
            dependents.delete(dependent);
            if (blocked.has(dependent)) {
              pending.push(dependent);
            }
          }
        }
      };

      const pushFrame = (node: string): void => {
        pathStack.push(node);
        blocked.add(node);
        frames.push({ v: node, neighbors: neighborsOf(node), index: 0, found: false });
      };

      pushFrame(start);

      while (frames.length > 0 && cycles.length < limit) {
        const frame = frames[frames.length - 1];
        if (!frame) {
          break;
        }
        if (frame.index < frame.neighbors.length) {
          const neighbor = frame.neighbors[frame.index];
          frame.index += 1;
          if (neighbor === undefined) {
            continue;
          }
          if (neighbor === start) {
            cycles.push(canonicalizeCycle([...pathStack]));
            frame.found = true;
            continue;
          }
          if (!blocked.has(neighbor)) {
            pushFrame(neighbor);
          }
          continue;
        }

        frames.pop();
        pathStack.pop();
        if (frame.found) {
          unblock(frame.v);
          if (frames.length > 0) {
            const parent = frames[frames.length - 1];
            if (parent) {
              parent.found = true;
            }
          }
        } else {
          for (const neighbor of frame.neighbors) {
            let dependents = blockedBy.get(neighbor);
            if (!dependents) {
              dependents = new Set<string>();
              blockedBy.set(neighbor, dependents);
            }
            dependents.add(frame.v);
          }
        }
      }
    }
  }

  return sortCycles(cycles);
}
