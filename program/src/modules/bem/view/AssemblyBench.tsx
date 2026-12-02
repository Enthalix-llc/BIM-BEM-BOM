// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE BENCH under the assembly. Vertical headers on the left — ZONE EQUIPMENT ·
// AIR LOOP · COILS · PLANT LOOP · RESOURCE · CONTROLS, the engine's own
// organisation (by loop and by side, not by function) — one open at a time, its
// components on the shelf beside it.
//
// THE CARDS ARE ENERGYPLUS COMPONENTS (user, 2026-09-11). The shelf is the
// catalogue read from the engine's schema (epCatalogue.ts), and two tiers sit on
// it together, because the engine takes both in one file: a TEMPLATE is one
// object the engine expands into many, a COMPONENT is one object wired here.
// The user's own grammar says which is which at a glance:
//
//     ideal loads   a full solid border      the fallback every zone has
//     template      left and bottom borders  one object, expanded
//     component     the left border only     one object, wired here
//
// and the header carries the two toggles that show them, either or both.
//
// WHAT A COMPONENT IS is said HERE, where it is chosen (user, 2026-12-02: "The tooltip for components should occur in the frame not the
// main view, as the main view has its details showing in right column"): hovering a tile shows its tip beside the tile, inside the
// bench — the short name spelt out, the long name and what it does, the EnergyPlus object it writes, its tier. A card placed on the
// sheet has no tip of its own; its settings are the right column's.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type PaletteGroup, type PaletteItem, PALETTE, PALETTE_GROUPS } from "../core/assembly.js";
import { type Catalogue, type Tier } from "../core/epCatalogue.js";
import { startPaletteDrag } from "./assemblyDrag.js";
import { GROUP_COLOR } from "./SystemsAssembly.js";
import { cardExplain } from "../core/cardNames.js";

const TIERS: Array<{ t: Tier; label: string; title: string }> = [
  { t: "template", label: "Template", title: "one object the engine expands into many — fast and complete, but nothing can be wired into it" },
  { t: "component", label: "Custom", title: "one EnergyPlus object each, wired here — what a ground loop or a variable-speed heat pump needs" },
];
const TIER_WORDS: Record<Tier, string> = {
  ideal: "Ideal loads — the fallback every zone has",
  template: "Template — one object the engine expands into many; nothing is wired into it",
  component: "Custom — one EnergyPlus object, wired here",
};
/** THE TILE'S TIP: cardExplain's words for the card the tile places (the same words the card's name is read by), its tier on the mechanical
 *  bench, and where a placed card's settings are; a coil or schedule dropped ONTO a card says what it does */
function tileExplain(it: PaletteItem, cat: Catalogue | null, tiers: boolean): { head: string; lines: string[] } {
  if (it.attach) return { head: it.label, lines: [it.sub] };
  const e = cardExplain({ kind: it.node ?? "component", cls: it.cls, fields: {} }, cat, null);
  return { head: e.head, lines: [...e.lines, ...(tiers && it.tier ? [TIER_WORDS[it.tier]] : []), "drag it onto the sheet; a placed card's settings are in the right column"] };
}
const read = (k: string, dflt: boolean): boolean => { const v = window.localStorage.getItem(k); return v === null ? dflt : v === "1"; };

/** `shelves` / `title` (2026-10-02): the ELECTRICAL sheet's bench is this one over its own catalogue — its shelves, no tiers, no attachments */
export function AssemblyBench(p: { catalogue: Catalogue | null; shelves?: string[]; title?: string }): React.ReactElement {
  const shelves = p.shelves ?? PALETTE_GROUPS, store = p.shelves ? `bim-asm-group-${(p.title ?? "elec").split(" · ").pop()!.toLowerCase()}` : "bim-asm-group";   // a store per discipline (2026-10-02: PLUMBING read ELECTRICAL's shelf)
  const [group, setGroup] = useState<PaletteGroup>(() => { const g = window.localStorage.getItem(store) as PaletteGroup | null; return g && shelves.includes(g) ? g : shelves[0] as PaletteGroup; });
  const [template, setTemplate] = useState(() => read("bim-asm-template", true));
  const [custom, setCustom] = useState(() => read("bim-asm-custom", true));
  useEffect(() => { window.localStorage.setItem(store, group); }, [group, store]);
  useEffect(() => { window.localStorage.setItem("bim-asm-template", template ? "1" : "0"); }, [template]);
  useEffect(() => { window.localStorage.setItem("bim-asm-custom", custom ? "1" : "0"); }, [custom]);

  // ideal loads rides with the templates, and is always its shelf's first item (the user's ruling)
  const tiers: Tier[] = p.shelves ? ["component"] : [...(template ? (["ideal", "template"] as Tier[]) : []), ...(custom ? (["component"] as Tier[]) : [])];
  const fromCat: PaletteItem[] = (p.catalogue ? p.catalogue.byShelf(group, tiers) : []).map((e) => ({
    // THE SHORT NAME on the tile (user, 2026-12-02): the card dropped from it reads the same; the long name and what it is on hover
    id: e.cls, group: e.shelf as PaletteGroup, label: e.label, ...(e.short ? { short: e.short } : {}), sub: e.sub, node: "component" as const, cls: e.cls, tier: e.tier,
  }));
  const order: Record<Tier, number> = { ideal: 0, template: 1, component: 2 };
  fromCat.sort((a, b) => (order[a.tier ?? "component"] - order[b.tier ?? "component"]) || a.label.localeCompare(b.label));
  // the attachments (coils and the availability schedule dropped ONTO a card) have no class of their own; they stay as they were
  const attachments = PALETTE.filter((it) => it.group === group && it.attach);
  // THE ZONE CARD (user, 2026-10-16: "they are not offered in the frame below the mechanical systems view, so how can they be
  // assembled?"): not an engine component, so the catalogue has none — the sheet's own Zone, on ZONE EQUIPMENT whatever tiers are shown,
  // right after Ideal loads (the shelf's first item, the user's ruling)
  const zoneTile = !p.shelves && group === "ZONE EQUIPMENT" ? PALETTE.filter((it) => it.node === "zone") : [];
  const nIdeal = fromCat.filter((it) => it.tier === "ideal").length;
  const items = [...fromCat.slice(0, nIdeal), ...zoneTile, ...fromCat.slice(nIdeal), ...(custom && !p.shelves ? attachments : [])];

  // the tip beside the hovered tile (right of it, else left), kept inside the bench: the frame clips what leaves it
  const bench = useRef<HTMLDivElement>(null), tipEl = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ left: number; right: number; top: number; head: string; lines: string[] } | null>(null);
  const showTip = (el: HTMLElement, it: PaletteItem): void => {
    const b = bench.current?.getBoundingClientRect(), r = el.getBoundingClientRect(); if (!b) return;
    setTip({ left: r.left - b.left, right: r.right - b.left, top: r.top - b.top, ...tileExplain(it, p.catalogue, !p.shelves) });
  };
  useLayoutEffect(() => {
    const el = tipEl.current, b = bench.current; if (!el || !b || !tip) return;
    const bw = b.clientWidth, bh = b.clientHeight;
    el.style.maxWidth = "";   // a frame too short for the tip: as wide as the bench, so its lines wrap less
    if (el.offsetHeight > bh - 8) el.style.maxWidth = `${bw - 8}px`;
    const tw = el.offsetWidth, th = el.offsetHeight;
    let x = tip.right + 6;
    if (x + tw > bw - 4) x = tip.left - 6 - tw;
    if (x < 4) x = Math.max(4, Math.min(tip.left, bw - 4 - tw));
    const y = Math.max(4, Math.min(tip.top, bh - 4 - th));
    el.style.left = `${x}px`; el.style.top = `${y}px`;
  }, [tip]);
  useEffect(() => setTip(null), [group, template, custom]);

  return (
    <div className="asmBench" ref={bench}>
      <div className="asmRail">
        {shelves.map((g) => (
          <button key={g} className={`asmRailBtn${group === g ? " on" : ""}`} style={{ borderLeftColor: GROUP_COLOR[g] ?? "#d4a017" }} onClick={() => setGroup(g as PaletteGroup)}>{g}</button>
        ))}
      </div>
      <div className="asmShelf" onScroll={() => setTip(null)}>
        <div className="asmShelfHead">
          <b>{p.title ?? "SYSTEMS · MECHANICAL"}</b>
          {!p.shelves && <span className="asmTierBtns">
            {TIERS.map((x) => (
              <button key={x.t} className={`asmTierBtn${(x.t === "template" ? template : custom) ? " on" : ""}`} title={x.title}
                onClick={() => (x.t === "template" ? setTemplate(!template) : setCustom(!custom))}>{x.label}</button>
            ))}
          </span>}
          <span className="muted">{items.length} component{items.length === 1 ? "" : "s"}{!p.catalogue ? " · the schema is not read" : ""}</span>
        </div>
        <div className="asmTiles">
          {items.map((it) => (
            <div key={it.id} className={`asmTile tier-${it.attach ? "attach" : it.node === "zone" ? "zone" : it.tier ?? "component"}`} style={{ borderColor: GROUP_COLOR[it.group] ?? "#d4a017" }}
              onPointerDown={(e) => { setTip(null); startPaletteDrag({ item: it }, it.short ?? it.label, e); }}
              onMouseEnter={(e) => showTip(e.currentTarget, it)} onMouseLeave={() => setTip(null)}>
              <div className="asmTileLabel">{it.short ?? it.label}</div>
            </div>
          ))}
          {!items.length && <div className="muted" style={{ padding: "8px 4px" }}>nothing on this shelf for the tiers shown — try the other button</div>}
        </div>
      </div>
      {tip && (
        <div className="asmTip" ref={tipEl} style={{ left: tip.left, top: tip.top }}>
          <div className="tipHead">{tip.head}</div>
          {tip.lines.map((t, i) => <div key={i} className="tipInfo">{t}</div>)}
        </div>
      )}
    </div>
  );
}
