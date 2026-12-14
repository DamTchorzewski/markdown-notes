import { describe, expect, it } from "vitest";

import { layoutGraph } from "./graph";

const node = (path: string) => ({ path, title: path, linksIn: 0 });

describe("layoutGraph", () => {
  it("keeps every node inside the area", () => {
    const graph = {
      nodes: ["a", "b", "c", "d"].map(node),
      edges: [
        { source: "a", target: "b" },
        { source: "b", target: "c" },
      ],
    };
    for (const p of layoutGraph(graph, 400, 300)) {
      expect(p.x).toBeGreaterThanOrEqual(20);
      expect(p.x).toBeLessThanOrEqual(380);
      expect(p.y).toBeGreaterThanOrEqual(20);
      expect(p.y).toBeLessThanOrEqual(280);
    }
  });

  it("puts linked notes closer than unlinked ones", () => {
    const graph = { nodes: ["a", "b", "c"].map(node), edges: [{ source: "a", target: "b" }] };
    const [a, b, c] = layoutGraph(graph, 600, 600);
    const dist = (p?: { x: number; y: number }, q?: { x: number; y: number }) =>
      Math.hypot((p?.x ?? 0) - (q?.x ?? 0), (p?.y ?? 0) - (q?.y ?? 0));
    expect(dist(a, b)).toBeLessThan(dist(a, c));
  });

  it("is empty for an empty vault", () => {
    expect(layoutGraph({ nodes: [], edges: [] }, 100, 100)).toEqual([]);
  });
});
