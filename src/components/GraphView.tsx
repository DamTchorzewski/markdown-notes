import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { layoutGraph } from "../lib/graph";
import { linkGraph, type Graph } from "../lib/ipc";

const WIDTH = 1000;
const HEIGHT = 700;

interface Props {
  current: string | null;
  revision: number;
  onOpen: (path: string) => void;
  onError: (error: unknown) => void;
}

/** Every note and the links between them; the open note and its neighbours stand out. */
export function GraphView({ current, revision, onOpen, onError }: Props) {
  const { t } = useTranslation();
  const [graph, setGraph] = useState<Graph | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    linkGraph().then((g) => {
      if (!cancelled) setGraph(g);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [revision, onError]);

  const placed = useMemo(() => (graph ? layoutGraph(graph, WIDTH, HEIGHT) : []), [graph]);
  const at = useMemo(() => new Map(placed.map((p) => [p.path, p])), [placed]);
  const focus = hover ?? current;
  const near = useMemo(() => {
    const set = new Set<string>();
    if (!graph || !focus) return set;
    for (const e of graph.edges) {
      if (e.source === focus) set.add(e.target);
      if (e.target === focus) set.add(e.source);
    }
    return set;
  }, [graph, focus]);

  if (!graph) return null;
  if (graph.nodes.length === 0) return <p className="muted placeholder">{t("graph.empty")}</p>;
  return (
    <section className="graph" aria-label={t("graph.title")}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label={t("graph.summary", { count: graph.nodes.length })}
      >
        <g className="edges">
          {graph.edges.map((e) => {
            const a = at.get(e.source);
            const b = at.get(e.target);
            if (!a || !b) return null;
            const lit = focus !== null && (e.source === focus || e.target === focus);
            return (
              <line key={`${e.source}>${e.target}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={lit ? "lit" : ""} />
            );
          })}
        </g>
        {placed.map((p) => {
          const cls = p.path === current ? "current" : near.has(p.path) ? "near" : focus ? "far" : "";
          return (
            <g
              key={p.path}
              className={`node ${cls}`}
              transform={`translate(${p.x} ${p.y})`}
              role="link"
              tabIndex={0}
              aria-label={p.title}
              onClick={() => {
                onOpen(p.path);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") onOpen(p.path);
              }}
              onMouseEnter={() => {
                setHover(p.path);
              }}
              onMouseLeave={() => {
                setHover(null);
              }}
            >
              <circle r={5 + Math.min(10, Math.sqrt(p.linksIn) * 2.5)} />
              <text y={-12}>{p.title}</text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
