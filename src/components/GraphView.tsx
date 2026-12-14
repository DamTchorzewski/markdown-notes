import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { layoutGraph } from "../lib/graph";
import { linkGraph, listTags, search, type Graph, type TagCount } from "../lib/ipc";
import { isWithin, parentOf } from "../lib/paths";

const WIDTH = 1000;
const HEIGHT = 700;

interface Props {
  folders: string[];
  current: string | null;
  revision: number;
  onOpen: (path: string) => void;
  onError: (error: unknown) => void;
}

/** Every note and the links between them; the open note and its neighbours stand out. */
export function GraphView({ folders, current, revision, onOpen, onError }: Props) {
  const { t } = useTranslation();
  const [full, setFull] = useState<Graph | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const [tag, setTag] = useState("");
  const [tags, setTags] = useState<TagCount[]>([]);
  const [tagged, setTagged] = useState<Set<string> | null>(null);
  const [local, setLocal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([linkGraph(), listTags()]).then(([g, found]) => {
      if (cancelled) return;
      setFull(g);
      setTags(found);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [revision, onError]);

  useEffect(() => {
    if (!tag) return;
    let cancelled = false;
    search({ text: "", tags: [tag], limit: 500 }).then((hits) => {
      if (!cancelled) setTagged(new Set(hits.map((h) => h.path)));
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [tag, revision, onError]);

  /** The notes left after the folder, tag and "local" filters, with the links between them. */
  const graph = useMemo<Graph | null>(() => {
    if (!full) return null;
    let keep = full.nodes.filter(
      (n) => (!folder || isWithin(parentOf(n.path), folder)) && (!tag || !tagged || tagged.has(n.path)),
    );
    if (local && current) {
      const near = new Set([current]);
      for (const e of full.edges) {
        if (e.source === current) near.add(e.target);
        if (e.target === current) near.add(e.source);
      }
      keep = full.nodes.filter((n) => near.has(n.path));
    }
    const paths = new Set(keep.map((n) => n.path));
    return { nodes: keep, edges: full.edges.filter((e) => paths.has(e.source) && paths.has(e.target)) };
  }, [full, folder, tag, tagged, local, current]);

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
  return (
    <section className="graph" aria-label={t("graph.title")}>
      <div className="graph-filters">
        <label>
          {t("search.folder")}
          <select
            value={folder}
            onChange={(e) => {
              setFolder(e.target.value);
            }}
          >
            <option value="">{t("search.everywhere")}</option>
            {folders.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("graph.tag")}
          <select
            value={tag}
            onChange={(e) => {
              setTagged(null);
              setTag(e.target.value);
            }}
          >
            <option value="">{t("graph.anyTag")}</option>
            {tags.map((x) => (
              <option key={x.tag} value={x.tag}>
                #{x.tag}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={local}
            disabled={!current}
            onChange={(e) => {
              setLocal(e.target.checked);
            }}
          />
          {t("graph.local")}
        </label>
      </div>
      {graph.nodes.length === 0 && <p className="muted placeholder">{t("graph.empty")}</p>}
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
