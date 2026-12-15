import Graphology from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import { useEffect, useRef } from "react";
import Sigma from "sigma";

import type { Graph } from "../lib/ipc";

interface Props {
  graph: Graph;
  current: string | null;
  onOpen: (path: string) => void;
  /** The node under the pointer, for the list next to the canvas. */
  onHover?: (path: string | null) => void;
  /** A node highlighted from outside (the list next to the canvas). */
  highlight?: string | null;
  /** A small canvas (the right panel): fewer labels. */
  compact?: boolean;
  label: string;
  /** Called when WebGL cannot be used after all, so the caller draws the SVG map instead. Check `hasWebGL` first. */
  onUnsupported: () => void;
}

interface Palette {
  node: string;
  near: string;
  current: string;
  edge: string;
  lit: string;
  label: string;
  faded: string;
}

/** The theme's colours (design.md), read from the CSS custom properties. */
function readPalette(element: HTMLElement): Palette {
  const css = getComputedStyle(element);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    node: v("--graph-node", "#9a8f84"),
    near: v("--graph-near", "#9cc4a4"),
    current: v("--accent", "#f2836b"),
    edge: v("--graph-edge", "#4a433d"),
    lit: v("--accent", "#f2836b"),
    label: v("--fg", "#ece6df"),
    faded: v("--graph-faded", "#3a3530"),
  };
}

/** Builds the graphology graph and lays it out with ForceAtlas2 (deterministic: nodes start on a circle). */
function build(graph: Graph): Graphology {
  const g = new Graphology({ type: "directed", multi: false });
  const n = graph.nodes.length;
  graph.nodes.forEach((node, i) => {
    g.addNode(node.path, {
      label: node.title,
      x: Math.cos((2 * Math.PI * i) / Math.max(1, n)) * 100,
      y: Math.sin((2 * Math.PI * i) / Math.max(1, n)) * 100,
      size: 4 + Math.min(10, Math.sqrt(node.linksIn) * 2.2),
    });
  });
  for (const e of graph.edges) {
    if (e.source !== e.target && g.hasNode(e.source) && g.hasNode(e.target) && !g.hasEdge(e.source, e.target)) {
      g.addEdge(e.source, e.target, { size: 1 });
    }
  }
  if (n > 1) {
    const iterations = n > 2000 ? 60 : n > 500 ? 120 : 250;
    forceAtlas2.assign(g, { iterations, settings: { ...forceAtlas2.inferSettings(g), barnesHutOptimize: n > 300 } });
  }
  return g;
}

/** The map of links drawn with WebGL (sigma.js): the open or hovered note and its neighbours stand out. */
export function GraphCanvas({ graph, current, onOpen, onHover, highlight, compact, label, onUnsupported }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<Sigma | null>(null);
  const focus = useRef<{ hover: string | null; current: string | null; highlight: string | null }>({
    hover: null,
    current,
    highlight: highlight ?? null,
  });
  const callbacks = useRef({ onOpen, onHover });
  useEffect(() => {
    callbacks.current = { onOpen, onHover };
  }, [onOpen, onHover]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const g = build(graph);
    let palette = readPalette(element);
    const near = (node: string, of: string) => node === of || g.areNeighbors(node, of);
    let sigma: Sigma;
    try {
      sigma = new Sigma(g, element, {
        allowInvalidContainer: true,
        renderEdgeLabels: false,
        labelFont: "inherit",
        labelSize: compact ? 11 : 13,
        labelWeight: "500",
        labelColor: { color: palette.label },
        defaultEdgeColor: palette.edge,
        // Few notes: every label; many: only the larger nodes until zoomed in.
        labelRenderedSizeThreshold: graph.nodes.length < 150 ? 0 : compact ? 7 : 5,
        zIndex: true,
        nodeReducer: (node, data) => {
          const { hover, current: open, highlight: lit } = focus.current;
          const on = hover ?? lit ?? open;
          const out = { ...data, color: palette.node, zIndex: 0 };
          if (node === open) return { ...out, color: palette.current, zIndex: 2, forceLabel: true };
          if (!on) return out;
          if (node === on) return { ...out, color: palette.current, zIndex: 2, forceLabel: true, highlighted: true };
          if (near(node, on)) return { ...out, color: palette.near, zIndex: 1, forceLabel: !compact };
          return { ...out, color: palette.faded, label: "" };
        },
        edgeReducer: (edge, data) => {
          const { hover, current: open, highlight: lit } = focus.current;
          const on = hover ?? lit ?? open;
          if (!on) return { ...data, color: palette.edge };
          const [a, b] = g.extremities(edge);
          return a === on || b === on
            ? { ...data, color: palette.lit, size: 1.6, zIndex: 1 }
            : { ...data, color: palette.edge, hidden: hover !== null || lit !== null };
        },
      });
    } catch {
      // No WebGL after all (a lost context, a blocked GPU): the caller draws the SVG map.
      onUnsupported();
      return;
    }
    renderer.current = sigma;
    sigma.on("enterNode", ({ node }) => {
      focus.current.hover = node;
      element.style.cursor = "pointer";
      callbacks.current.onHover?.(node);
      sigma.refresh({ skipIndexation: true });
    });
    sigma.on("leaveNode", () => {
      focus.current.hover = null;
      element.style.cursor = "";
      callbacks.current.onHover?.(null);
      sigma.refresh({ skipIndexation: true });
    });
    sigma.on("clickNode", ({ node }) => {
      callbacks.current.onOpen(node);
    });
    // The theme follows the system: read the colours again when it changes.
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const repaint = () => {
      palette = readPalette(element);
      sigma.setSetting("labelColor", { color: palette.label });
      sigma.refresh({ skipIndexation: true });
    };
    scheme.addEventListener("change", repaint);
    return () => {
      scheme.removeEventListener("change", repaint);
      sigma.kill();
      renderer.current = null;
    };
    // onUnsupported is called at most once; the graph object changes with the filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, compact]);

  useEffect(() => {
    focus.current.current = current;
    focus.current.highlight = highlight ?? null;
    renderer.current?.refresh({ skipIndexation: true });
  }, [current, highlight]);

  return <div className={`graph-canvas${compact ? " compact" : ""}`} ref={host} role="img" aria-label={label} />;
}
