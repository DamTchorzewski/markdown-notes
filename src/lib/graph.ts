// A small force layout for the link graph: no library, deterministic (nodes start on a circle), O(n²) per step,
// which is fine for a few thousand notes at most.
import type { Graph } from "./ipc";

export interface Placed {
  path: string;
  title: string;
  linksIn: number;
  x: number;
  y: number;
}

/** Places the nodes inside `width` × `height` so linked notes sit close and the rest spread out. */
export function layoutGraph(graph: Graph, width: number, height: number, steps = 250): Placed[] {
  const n = graph.nodes.length;
  if (n === 0) return [];
  const index = new Map(graph.nodes.map((node, i) => [node.path, i]));
  const radius = Math.min(width, height) / 2.5;
  const xs = graph.nodes.map((_, i) => width / 2 + radius * Math.cos((2 * Math.PI * i) / n));
  const ys = graph.nodes.map((_, i) => height / 2 + radius * Math.sin((2 * Math.PI * i) / n));
  const edges = graph.edges
    .map((e) => [index.get(e.source), index.get(e.target)] as const)
    .filter((e): e is readonly [number, number] => e[0] !== undefined && e[1] !== undefined);
  const k = Math.sqrt((width * height) / n) * 0.6;
  let heat = Math.min(width, height) / 10;
  for (let step = 0; step < steps; step++) {
    const dx = new Array<number>(n).fill(0);
    const dy = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const ox = (xs[i] ?? 0) - (xs[j] ?? 0) || 0.01;
        const oy = (ys[i] ?? 0) - (ys[j] ?? 0) || 0.01;
        const d2 = ox * ox + oy * oy;
        const push = (k * k) / d2;
        dx[i] = (dx[i] ?? 0) + ox * push;
        dy[i] = (dy[i] ?? 0) + oy * push;
        dx[j] = (dx[j] ?? 0) - ox * push;
        dy[j] = (dy[j] ?? 0) - oy * push;
      }
    }
    for (const [a, b] of edges) {
      const ox = (xs[a] ?? 0) - (xs[b] ?? 0);
      const oy = (ys[a] ?? 0) - (ys[b] ?? 0);
      const d = Math.sqrt(ox * ox + oy * oy) || 0.01;
      const pull = d / k;
      dx[a] = (dx[a] ?? 0) - ox * pull;
      dy[a] = (dy[a] ?? 0) - oy * pull;
      dx[b] = (dx[b] ?? 0) + ox * pull;
      dy[b] = (dy[b] ?? 0) + oy * pull;
    }
    for (let i = 0; i < n; i++) {
      // A weak pull to the centre keeps unlinked notes on screen.
      dx[i] = (dx[i] ?? 0) + (width / 2 - (xs[i] ?? 0)) * 0.05;
      dy[i] = (dy[i] ?? 0) + (height / 2 - (ys[i] ?? 0)) * 0.05;
      const len = Math.hypot(dx[i] ?? 0, dy[i] ?? 0) || 1;
      const move = Math.min(len, heat);
      xs[i] = Math.min(width - 20, Math.max(20, (xs[i] ?? 0) + ((dx[i] ?? 0) / len) * move));
      ys[i] = Math.min(height - 20, Math.max(20, (ys[i] ?? 0) + ((dy[i] ?? 0) / len) * move));
    }
    heat *= 0.97;
  }
  return graph.nodes.map((node, i) => ({ ...node, x: xs[i] ?? 0, y: ys[i] ?? 0 }));
}
