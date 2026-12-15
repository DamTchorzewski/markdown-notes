import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { linkGraph, type Graph } from "../lib/ipc";
import { RIGHT_TABS, TAB_KEY, type RightTab } from "../lib/panels";
import { noteTitle } from "../lib/paths";
import { hasWebGL } from "../lib/webgl";
import { AskPanel } from "./AskPanel";
import { GraphCanvas } from "./GraphCanvas";
import { NotePanel } from "./NotePanel";

interface Props {
  /** The open note, or null (none, or an encrypted one whose links are not shown). */
  path: string | null;
  revision: number;
  tab: RightTab;
  onTab: (tab: RightTab) => void;
  onOpen: (path: string, line?: number) => void;
  onJump: (line: number) => void;
  onSettings: () => void;
  onError: (error: unknown) => void;
}

/** The open note's neighbourhood: the note, the notes it links to and those that link to it, one step out. */
function LocalGraph({
  path,
  revision,
  onOpen,
  onError,
}: Pick<Props, "revision" | "onOpen" | "onError"> & { path: string }) {
  const { t } = useTranslation();
  const [full, setFull] = useState<Graph | null>(null);
  const [webgl, setWebgl] = useState(hasWebGL);

  useEffect(() => {
    let cancelled = false;
    linkGraph().then((g) => {
      if (!cancelled) setFull(g);
    }, onError);
    return () => {
      cancelled = true;
    };
  }, [revision, onError]);

  const local = useMemo<Graph | null>(() => {
    if (!full) return null;
    const near = new Set([path]);
    for (const e of full.edges) {
      if (e.source === path) near.add(e.target);
      if (e.target === path) near.add(e.source);
    }
    return {
      nodes: full.nodes.filter((n) => near.has(n.path)),
      edges: full.edges.filter((e) => near.has(e.source) && near.has(e.target)),
    };
  }, [full, path]);

  if (!local) return null;
  const others = local.nodes.filter((n) => n.path !== path);
  if (others.length === 0) return <p className="muted">{t("graph.noNeighbours")}</p>;
  const label = t("graph.localSummary", { title: noteTitle(path), count: others.length });
  return (
    <div className="local-graph">
      {webgl ? (
        <GraphCanvas
          graph={local}
          current={path}
          onOpen={onOpen}
          compact
          label={label}
          onUnsupported={() => {
            setWebgl(false);
          }}
        />
      ) : (
        <p className="muted">{label}</p>
      )}
      <ul className="links neighbours" aria-label={label}>
        {others.map((n) => (
          <li key={n.path}>
            <button
              type="button"
              className="link"
              onClick={() => {
                onOpen(n.path);
              }}
            >
              {n.title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The right-hand panel: the open note (outline, backlinks), its local graph, and semantic search. */
export function RightPanel({ path, revision, tab, onTab, onOpen, onJump, onSettings, onError }: Props) {
  const { t } = useTranslation();
  return (
    <aside className="right-panel" aria-label={t("panel.label")}>
      <div className="panel-tabs" role="tablist" aria-label={t("panel.tabs")}>
        {RIGHT_TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`right-tab-${name}`}
            aria-controls="right-tabpanel"
            aria-selected={tab === name}
            className={tab === name ? "active" : ""}
            onClick={() => {
              localStorage.setItem(TAB_KEY, name);
              onTab(name);
            }}
          >
            {t(`panel.tab.${name}`)}
          </button>
        ))}
      </div>
      <div className="panel-body" role="tabpanel" id="right-tabpanel" aria-labelledby={`right-tab-${tab}`}>
        {tab === "ask" && <AskPanel revision={revision} onOpen={onOpen} onSettings={onSettings} />}
        {tab !== "ask" && !path && <p className="muted">{t("panel.noNote")}</p>}
        {tab === "note" && path && (
          <NotePanel path={path} revision={revision} onOpen={onOpen} onJump={onJump} onError={onError} />
        )}
        {tab === "graph" && path && <LocalGraph path={path} revision={revision} onOpen={onOpen} onError={onError} />}
      </div>
    </aside>
  );
}
