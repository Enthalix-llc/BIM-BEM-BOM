// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// A CARD'S NAME (user, 2026-12-02: "The component title in the view should match the component name, and the component names should
// be abbreviated to give clarity (WSHP for water source to air heat pump, WWHP for water to water heat pump, ERV for Energy Recovery
// Ventilator)"). One name per card, read the same on the bench tile, the card's title and the column's name box: the user's own name
// when they typed one, else the component's SHORT name (the catalogue's `short`). The long name and what the component is go in the
// bench tile's hover tip, in the frame under the view (2026-12-02: a card on the sheet has its details in the right column). Nothing here is written into the model: a card's stored label (the bench's long name, kept so the rulings' names do not
// move) is read as the default when it is one of the program's own names.

import { CATALOGUE, type CatEntry } from "./epCatalogue.js";
import { NODE_LABEL, PALETTE, classOf, type AsmNode, type NodeKind } from "./assembly.js";

/** the abbreviations the short names use, in words — the hover tip spells a short name out with them */
export const ABBR: Record<string, string> = {
  WSHP: "water-source heat pump (water-to-air)", WWHP: "water-to-water heat pump", ASHP: "air-source heat pump",
  PTHP: "packaged terminal heat pump", PTAC: "packaged terminal air conditioner", DOAS: "dedicated outdoor-air system",
  ERV: "energy recovery ventilator", HRV: "heat recovery ventilator", GHX: "ground heat exchanger", HX: "heat exchanger",
  EUH: "electric unit heater", UH: "unit heater", EF: "exhaust fan", BB: "baseboard", EBB: "electric baseboard", HWBB: "hot-water baseboard",
  CC: "cooling coil", HC: "heating coil", VS: "variable speed", CT: "cooling tower", VAV: "variable-air-volume terminal", CV: "constant-volume terminal",
  HPWH: "heat pump water heater", EWH: "electric water heater", GWH: "gas water heater", HW: "hot-water", MW: "mixed-water", PV: "photovoltaic",
};

/** the template kinds' short names (the HVACTemplate cards and the sheet's own kinds) */
export const NODE_SHORT: Record<NodeKind, string> = {
  ashp: "ASHP", unitary: "Furnace + DX", pthp: "PTHP", ptac: "PTAC", wshp: "WSHP · template", baseboard: "BB", euh: "EUH", ideal: "Ideal loads", terminal: "Terminal",
  boiler: "Boiler", hwloop: "HW loop", tower: "CT", mwloop: "MW loop", doas: "DOAS", wholehouse: "Whole-house vent", exhaust: "EF",
  ground: "Ground", reclaim: "Reclaim", solar: "Solar", zone: "Zone", component: "Component",
};

interface CatLike { of(cls: string): CatEntry | null; entries?: Map<string, CatEntry> }
type CardLike = Pick<AsmNode, "kind" | "cls" | "fields" | "label">;

const WAHP_COIL = /WaterToAirHeatPump/;
const LATENT = ["latent_effectiveness_at_100_heating_air_flow", "latent_effectiveness_at_100_cooling_air_flow"] as const;

/** the component's short name. A Unitary system is a WSHP while its coils are water-to-air (the compile's default pair); a heat-recovery
 *  core with no latent recovery an HRV; a unit heater with a fuel or water coil a UH */
export function shortOf(n: CardLike, cat?: CatLike | null): string {
  if (n.kind !== "component") return NODE_SHORT[n.kind];
  const cls = n.cls ?? "", e = cat?.of(cls) ?? null, spec = CATALOGUE.find((x) => x.cls === cls);
  let short = e?.short ?? spec?.short ?? e?.narrow ?? e?.label ?? (cls || "Component");
  const f = n.fields ?? {};
  if (cls === "AirLoopHVAC:UnitarySystem") {
    const coils = [f.heating_coil_object_type, f.cooling_coil_object_type].filter((v): v is string => typeof v === "string" && !!v);
    if (coils.some((c) => !WAHP_COIL.test(c))) short = "Unitary";
  }
  if (cls === "HeatExchanger:AirToAir:SensibleAndLatent" && LATENT.every((k) => f[k] === 0)) short = "HRV";
  if (cls === "ZoneHVAC:UnitHeater" && /Fuel|Water|Steam/.test(String(f.heating_coil_object_type ?? ""))) short = "UH";
  return short;
}

/** the program's own names — the bench's long names, the short names, the template kinds' — read as "no name typed" on a card */
const PROGRAM_NAMES = new Set<string>([
  ...CATALOGUE.flatMap((x) => [x.label, x.short, ...(x.narrow ? [x.narrow] : [])]),
  ...PALETTE.map((x) => x.label), ...Object.values(NODE_LABEL), ...Object.values(NODE_SHORT), "ERV", "HRV",
]);
/** the user's own name on the card, or null when the label is one of the program's */
export function ownName(n: CardLike, cat?: CatLike | null): string | null {
  const l = n.label?.trim();
  if (!l || PROGRAM_NAMES.has(l)) return null;
  if (cat?.entries) for (const e of cat.entries.values()) if (e.label === l || e.short === l || e.narrow === l) return null;
  return l;
}
/** the card's title: the user's own name, else the short name (with the class's tag — a hot-water use's method) */
export function cardTitle(n: CardLike, cat?: CatLike | null): string {
  const own = ownName(n, cat);
  if (own) return own;
  const s = shortOf(n, cat), tag = n.kind === "component" ? cat?.of(n.cls ?? "")?.tag : undefined;
  return tag && !s.includes(tag) ? `${s} · ${tag}` : s;
}
/** a short name in words: each abbreviation spelt out ("WSHP · console" → "water-source heat pump (water-to-air), console"); null when
 *  the short name holds no abbreviation */
export function shortWords(short: string): string | null {
  const parts = short.split(/\s*·\s*/);
  const words = parts.map((p) => p.split(/\s+/).map((t) => ABBR[t] ?? t).join(" "));
  return words.join(", ") === parts.join(", ") ? null : words.join(", ");
}

/** THE BENCH TILE'S TIP (AssemblyBench): the name and what it abbreviates, what the component is, the EnergyPlus object it writes, and its coils or
 *  installed unit when it has them */
export function cardExplain(n: CardLike, cat?: CatLike | null, record?: string | null): { head: string; lines: string[] } {
  const short = shortOf(n, cat), own = ownName(n, cat), words = shortWords(short);
  const cls = classOf(n as AsmNode), e = n.kind === "component" ? cat?.of(cls) ?? null : null;
  const pal = n.kind !== "component" ? PALETTE.find((it) => it.node === n.kind) : undefined;
  const long = e?.label ?? pal?.label ?? NODE_LABEL[n.kind], sub = e?.sub ?? pal?.sub ?? "";
  const head = `${own ? `${own} · ` : ""}${short}${words ? ` — ${words}` : long !== short ? ` — ${long}` : ""}`;
  const lines: string[] = [];
  if (sub) lines.push(`${long}: ${sub}`);
  if (cls) lines.push(`EnergyPlus object: ${cls}`);
  if (/^AirLoopHVAC:Unitary/.test(cls)) {
    // with an installed unit named, the variable-speed pair is the unit's (its record is fitted as one); else the compile's default
    const f = n.fields ?? {}, whose = typeof f.equipment === "string" && f.equipment ? "the installed unit's" : "the default";
    const coil = (k: string, dflt: string): string => (typeof f[k] === "string" && f[k] ? String(f[k]) : `${dflt} (${whose})`);
    lines.push(`coils: heating ${coil("heating_coil_object_type", "Coil:Heating:WaterToAirHeatPump:VariableSpeedEquationFit")} · cooling ${coil("cooling_coil_object_type", "Coil:Cooling:WaterToAirHeatPump:VariableSpeedEquationFit")}`);
  }
  if (record) lines.push(`installed unit: ${record}`);
  return { head, lines };
}
