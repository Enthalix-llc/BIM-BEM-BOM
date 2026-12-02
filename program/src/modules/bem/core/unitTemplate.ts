// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE INSTALLED UNIT IS THE CARD'S TEMPLATE (user, 2026-12-02: "If a unit definition exists (and we need a template to properly define
// system components), then that should set the set (which can be edited with double click)" — and "The ADU WSHP needs to be of the same
// type as House as modified by the installed unit template"). An equipment record (library/equipment.json) says what the installed unit
// IS, so naming it on a card sets the card to it: the EnergyPlus class the record is written as, and every field the record decides —
// the card's own values on those fields removed, so the record governs and the column shows its values greyed, a double-click away from
// an override. Nothing is decided here that the generator does not already write from the record; this only stops a card contradicting it:
//
//   a water-to-air heat pump  → AirLoopHVAC:UnitarySystem with the variable-speed water-to-air coils (the record is fitted as a speed set),
//                               the airflows the record's (its top cooling and heating speeds, its lowest for no load)
//   a pump                    → Pump:VariableSpeed or Pump:ConstantSpeed, as the record's control says; its power the record's
//   an ERV                    → its class kept; the certified recovery and the fans' power the record's, at the card's rated flow
//
// The water heaters' records name their card's kind already (the PLUMBING sheet); they take no template.

import { substitute, patchNode, type Assembly, type AsmNode, type CatalogueLike } from "./assembly.js";
import { EQUIPMENT_FIELD, type EquipmentRecord } from "./equipmentRecord.js";
import { CATALOGUE } from "./epCatalogue.js";
import { ownName } from "./cardNames.js";
import type { SystemFields } from "./bemDb.js";

/** the coil pair a water-to-air heat pump's record is fitted as — the generator's variable-speed set */
export const VS_COILS: Readonly<Record<string, string>> = {
  heating_coil_object_type: "Coil:Heating:WaterToAirHeatPump:VariableSpeedEquationFit",
  cooling_coil_object_type: "Coil:Cooling:WaterToAirHeatPump:VariableSpeedEquationFit",
};
export interface UnitTemplate {
  /** the class the record is written as; null keeps the card's */
  cls: string | null;
  /** the fields the record decides — a card's own value on one is removed by the template */
  sets: (key: string) => boolean;
  /** fields the template states (the coil pair): a card's value equal to one is the template's, not an override */
  fields?: Readonly<Record<string, string>>;
  words: string;
}

export function templateOf(rec: EquipmentRecord): UnitTemplate | null {
  if (rec.kind === "water-to-air-heat-pump") return {
    cls: "AirLoopHVAC:UnitarySystem", fields: VS_COILS,
    // the coil classes and every airflow input (the method and the flow, per mode, and a WaterToAir parent's single one); the low-speed
    // no-load switch is a control choice, the card's
    sets: (k) => k in VS_COILS || (/supply_air_flow_rate/.test(k) && !/control_set_to_low_speed/.test(k)),
    words: "a Unitary system with variable-speed water-to-air coils — its speeds, coil water flows, airflows and blower from the record",
  };
  if (rec.kind === "pump") return {
    cls: rec.control === "variable" ? "Pump:VariableSpeed" : "Pump:ConstantSpeed",
    sets: (k) => k === "design_power_consumption" || /^coefficient_\d_of_the_part_load_performance_curve$/.test(k),
    words: rec.control === "variable" ? "a variable-speed pump — its power from the record, with the cube of the flow" : "a constant-speed pump — its power from the record whenever it runs",
  };
  if (rec.kind === "erv") return {
    cls: null,
    sets: (k) => /^(sensible|latent)_effectiveness_at_100_(heating|cooling)_air_flow$/.test(k) || k === "nominal_electric_power",
    words: "its certified recovery and its fans' power from the record, at the card's rated flow",
  };
  return null;
}

/** where a card naming a record differs from its template: the class, and the card's own values on fields the record decides */
export interface TemplateGap { classTo: string | null; overrides: Array<{ key: string; value: unknown }> }
export function templateGap(n: Pick<AsmNode, "cls" | "fields">, rec: EquipmentRecord): TemplateGap | null {
  const t = templateOf(rec);
  if (!t) return null;
  const classTo = t.cls && n.cls !== t.cls ? t.cls : null;
  const overrides = Object.entries(n.fields ?? {}).filter(([k, v]) => t.sets(k) && t.fields?.[k] !== v).map(([key, value]) => ({ key, value }));
  return { classTo, overrides };
}
export const gapCount = (g: TemplateGap | null): number => (g ? (g.classTo ? 1 : 0) + g.overrides.length : 0);

/** THE TEMPLATE APPLIED: the card changed in place to the record's class (its id, place, ID, lines and the settings a Unitary card
 *  carries kept — `substitute`), the record named, and the card's own values on the fields the record decides removed. What changed is
 *  returned in words, never silently */
export function applyTemplate(asm: Assembly, id: string, rec: EquipmentRecord, cat: CatalogueLike | null): { asm: Assembly; words: string[] } {
  const n = asm.nodes.find((x) => x.id === id), t = templateOf(rec);
  if (!n) return { asm, words: [] };
  let a = asm;
  const words: string[] = [];
  // the card's own values on the fields the record decides, read BEFORE a change of class drops them — every one named
  const cleared = Object.entries(n.fields ?? {}).filter(([k, v]) => t?.sets(k) && t.fields?.[k] !== v).map(([k, v]) => `${k.replace(/_/g, " ")} (${String(v)})`);
  if (t?.cls && n.cls !== t.cls) {
    const label = ownName(n) ?? CATALOGUE.find((x) => x.cls === t.cls)?.label ?? t.cls;
    const r = substitute(a, id, { node: "component", cls: t.cls, label }, cat);
    a = r.asm;
    // a pump stays a pump: the two pump classes share their inputs (the head, the control, the loop's ΔT on the card), so they all come along
    const pumpToPump = /^Pump:/.test(n.cls ?? "") && /^Pump:/.test(t.cls);
    if (pumpToPump) a = patchNode(a, id, (x) => ({ ...x, fields: { ...(n.fields ?? {}), ...(x.fields ?? {}) } }));
    const kept = asm.edges.filter((e) => e.from === id || e.to === id).length - r.dropped.length;
    words.push(`changed to ${t.cls} — ${kept} line${kept === 1 ? "" : "s"} kept${r.dropped.length ? `, dropped: ${r.dropped.map((d) => d.port).join(", ")}` : ""}`);
    const lost = pumpToPump ? [] : r.fieldsDropped.filter((k) => k !== EQUIPMENT_FIELD && !t.sets(k));
    if (lost.length) words.push(`not carried to the new class: ${lost.map((k) => k.replace(/_/g, " ")).join(", ")}`);
  }
  a = patchNode(a, id, (x) => {
    const f: SystemFields = {};
    for (const [k, v] of Object.entries(x.fields ?? {})) if (!t?.sets(k)) f[k] = v;
    f[EQUIPMENT_FIELD] = rec.key;
    return { ...x, fields: f };
  });
  if (cleared.length) words.push(`your values the record now sets, removed: ${cleared.join(", ")}`);
  if (t) words.push(`the installed unit sets ${t.words}`);
  return { asm: a, words };
}
