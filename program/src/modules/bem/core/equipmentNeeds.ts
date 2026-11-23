// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// WHAT EACH PIECE OF EQUIPMENT STILL NEEDS (user, 2026-11-23: "The unit exists (otherwise how could it be calibrated), so each system
// component should be defined … to avoid auto resizing for accuracy"). The instrument before the feature: for every system as WRITTEN
// (bem.db's `systems` rows — the objects, their classes, every field with its source), each PERFORMANCE field of each equipment object
// is put in one of five places:
//   typed           typed on the card from a datasheet (the field's source is the user's)
//   record          from an equipment record — the installed unit's own catalog data (not built yet: nothing reads this today)
//   stated          a value the program states: the engine's example (the 10-speed set, its curves), a cited default
//   engine-default  left blank, so the engine's own default applies (the schema names it)
//   autosize        sized by the engine to the design day — it follows the setpoints, never the unit installed
// A performance field is a NUMBER of an equipment class (the schema's own type), or a curve the equipment names — one entry per curve
// object, its coefficients counted once. Nodes, names, schedules and loop plumbing are not performance and are left out. Pure: the
// gate and the SYSTEMS column read the same census from the same rows.
import type { EpSchema } from "./epSchema.js";
import type { BemSystemRow } from "./bemDb.js";

export type NeedSource = "typed" | "record" | "stated" | "engine-default" | "autosize";
export const NEED_SOURCES: NeedSource[] = ["autosize", "stated", "engine-default", "record", "typed"];
export const NEED_WORDS: Record<NeedSource, string> = {
  autosize: "autosized — follows the design day, not the unit installed",
  stated: "stated by the program — the engine's example or a cited default",
  "engine-default": "blank — the engine's own default",
  record: "from the installed unit's catalog record",
  typed: "typed from a datasheet",
};

export interface NeedField { cls: string; obj: string; key: string; label: string; value: string; units: string | null; source: NeedSource }
export interface NeedObject { cls: string; name: string; fields: NeedField[] }
export interface RowNeeds {
  /** the system as written (bem.db systems.id) */
  id: string; kind: string; label: string;
  objects: NeedObject[];
  counts: Record<NeedSource, number>;
  /** everything but typed and record: what a datasheet would replace */
  needs: number;
  /** a row that writes objects and itemises no fields (the PV arrays): its values are in its note, not counted */
  notItemised: boolean;
}

/** the equipment classes — what a maker's datasheet describes. Loops are kept for their design flow; everything that only joins,
 *  controls or sizes (branches, nodes, managers, EMS, Sizing:*, schedules) is not equipment */
const EQUIPMENT = /^(Coil:|Fan:|Pump:|GroundHeatExchanger:|WaterHeater:|HeatExchanger:|ZoneHVAC:|AirLoopHVAC:Unitary|AirTerminal:|Generator:|ElectricLoadCenter:Inverter|ElectricLoadCenter:Storage|Exterior:FuelEquipment|Boiler:|CoolingTower:|Chiller:|HeatPump:|SolarCollector|Site:GroundTemperature:Undisturbed|PlantLoop$|CondenserLoop$)/;
const CURVE = /^(Curve:|Table:)/;
/** zone plumbing under the ZoneHVAC: prefix — lists and connections, not equipment */
const NOT_EQUIPMENT = /^ZoneHVAC:(EquipmentList|EquipmentConnections|AirDistributionUnit)$/;
/** numbers that are not performance: a curve's own validity limits and the like never reach here; these are bookkeeping */
const NOT_PERFORMANCE = /(^|_)(node|name)$|_schedule$|end_use_subcategory|^number_of_speeds$|^nominal_speed_level$|_sequence(_\d+)?$|convergence/;

const empty = (): Record<NeedSource, number> => ({ typed: 0, record: 0, stated: 0, "engine-default": 0, autosize: 0 });

function sourceOf(value: string, src: string): NeedSource {
  if (/^auto(size|calculate)$/i.test(value)) return "autosize";
  if (src === "user") return "typed";
  if (src === "record") return "record";
  return "stated";
}

/** the census of every system row; a row without equipment objects is left out */
export function equipmentNeeds(rows: ReadonlyArray<BemSystemRow>, schema: EpSchema | null): RowNeeds[] {
  const out: RowNeeds[] = [];
  for (const r of rows) {
    // a row that itemises no fields (the PV arrays: their values are in the row's note) is named as such — never read as blanks
    if (!r.fields.length) { if (r.objects > 0 && r.objectClasses?.some((c) => EQUIPMENT.test(c))) out.push({ id: r.id, kind: r.kind, label: r.label, objects: [], counts: empty(), needs: 0, notItemised: true }); continue; }
    const cls = new Map<string, string>();
    r.objectNames.forEach((n, i) => { const c = r.objectClasses?.[i]; if (c) cls.set(n, c); });
    const objects: NeedObject[] = [];
    const byObj = new Map<string, BemSystemRow["fields"]>();
    for (const f of r.fields) (byObj.get(f.obj) ?? byObj.set(f.obj, []).get(f.obj)!).push(f);
    for (const name of r.objectNames) {
      const c = cls.get(name) ?? "";
      const fs = byObj.get(name) ?? [];
      if (CURVE.test(c)) {
        // a curve the equipment names: one entry, its source the coefficients'
        const first = fs.find((f) => f.value !== "") ?? null;
        objects.push({ cls: c, name, fields: [{ cls: c, obj: name, key: "curve", label: "performance curve", value: c.replace(/^Curve:/, ""), units: null, source: first ? sourceOf(first.value, first.source) : "stated" }] });
        continue;
      }
      if (!EQUIPMENT.test(c) || NOT_EQUIPMENT.test(c)) continue;
      const fields: NeedField[] = [];
      const ep = schema?.classOf(c) ?? null;
      const seen = new Set<string>();
      for (const f of fs) {
        seen.add(f.key);
        if (NOT_PERFORMANCE.test(f.key)) continue;
        const sf = ep?.fields.find((x) => x.key === f.key) ?? null;
        // the schema's own type decides — a number (autosizable or not); an unread class keeps a field whose value reads as a number
        const numeric = sf ? sf.kind === "number" || sf.autosizable || sf.autocalculatable : /^-?[\d.]+(e-?\d+)?$/i.test(f.value) || /^auto/i.test(f.value);
        if (!numeric) continue;
        fields.push({ cls: c, obj: name, key: f.key, label: f.label, value: f.value, units: f.units, source: sourceOf(f.value, f.source) });
      }
      // a number left blank that the engine defaults: the engine's value stands in for the unit's
      for (const sf of ep?.fields ?? []) {
        if (seen.has(sf.key) || NOT_PERFORMANCE.test(sf.key) || sf.kind !== "number" || sf.default === null || typeof sf.default !== "number") continue;
        fields.push({ cls: c, obj: name, key: sf.key, label: sf.label, value: String(sf.default), units: sf.units, source: "engine-default" });
      }
      if (fields.length) objects.push({ cls: c, name, fields });
    }
    const notItemised = r.objects > 0 && !r.fields.length && r.objectClasses?.some((c) => EQUIPMENT.test(c));
    if (!objects.length && !notItemised) continue;
    const counts = empty();
    for (const o of objects) for (const f of o.fields) counts[f.source]++;
    out.push({ id: r.id, kind: r.kind, label: r.label, objects, counts, needs: counts.autosize + counts.stated + counts["engine-default"], notItemised: !!notItemised });
  }
  return out;
}

/** an ERV's own objects, written into the row of the unit it serves: its core, its stand-alone unit and its two fans (named "<zone> ERV …") */
const isErv = (o: NeedObject): boolean => /^(HeatExchanger:AirToAir|ZoneHVAC:EnergyRecoveryVentilator)/.test(o.cls) || (/^Fan:/.test(o.cls) && / ERV /.test(o.name));
/** which written objects belong to a card, by the card's class — a loop row holds its pump and its exchanger together, so a Pump card
 *  takes the Pump objects and an exchanger card the exchanger's and its ground model's; an ERV card its own objects out of the unit's
 *  row; every other card its rows less those */
export function cardObjectFilter(cardCls: string | undefined): (o: NeedObject) => boolean {
  if (!cardCls) return () => true;
  if (/^Pump:/.test(cardCls)) return (o) => /^Pump:/.test(o.cls);
  if (/^GroundHeatExchanger:/.test(cardCls)) return (o) => /^(GroundHeatExchanger:|Site:GroundTemperature:)/.test(o.cls);
  if (/^HeatExchanger:AirToAir/.test(cardCls)) return isErv;
  return (o) => !isErv(o) && !/^(Pump:|GroundHeatExchanger:|Site:GroundTemperature:|PlantLoop$|CondenserLoop$)/.test(o.cls);
}

/** a card's census: its rows (through rulingIds / splitIds, as the QA marks are), the objects that are its own. A sheet whose cards share
 *  one written row (PLUMBING's heaters all in "DHW") names them by prefix: the objects whose names start with the card's ID or label */
export function needsForCard(cardId: string, cardCls: string | undefined, ids: { rulingIds: Record<string, string>; splitIds?: Record<string, string[]> }, census: RowNeeds[],
  byName?: { rows: string[]; prefixes: string[] }): { objects: NeedObject[]; counts: Record<NeedSource, number>; needs: number; rows: string[] } {
  const rowIds = byName ? byName.rows : ids.splitIds?.[cardId] ?? (ids.rulingIds[cardId] ? [ids.rulingIds[cardId]!] : []);
  const cls = cardObjectFilter(cardCls), pre = byName?.prefixes.filter((x) => x.trim()) ?? [];
  const keep = (o: NeedObject): boolean => (pre.length ? pre.some((x) => o.name === x || o.name.startsWith(`${x} `)) : cls(o));
  const objects = census.filter((r) => rowIds.includes(r.id)).flatMap((r) => r.objects.filter(keep));
  const counts = empty();
  for (const o of objects) for (const f of o.fields) counts[f.source]++;
  return { objects, counts, needs: counts.autosize + counts.stated + counts["engine-default"], rows: rowIds };
}

/** one line in words: "autosize 9 · stated 412 · engine default 31 · typed 2" (zeros left out) */
export function needsLine(c: Record<NeedSource, number>): string {
  const word: Record<NeedSource, string> = { autosize: "autosize", stated: "stated", "engine-default": "engine default", record: "record", typed: "typed" };
  return NEED_SOURCES.filter((s) => c[s] > 0).map((s) => `${word[s]} ${c[s]}`).join(" · ") || "nothing itemised";
}
