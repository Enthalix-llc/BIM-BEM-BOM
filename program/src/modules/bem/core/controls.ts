// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE CONTROLS TAB'S APPROACHES (the user, 2026-11-30: "We need to create a control tab where we can create control approaches for
// systems" — the review is references/energyplus-controls.md in the house repository). An approach is a ruling with an "in force"
// switch, applied to every run (the user's ruling the same day); each compiles to the engine's own objects through the generator and
// is refused BY NAME when it cannot be written — never silently dropped. Pure: no I/O, no React.
//
// ERV ROUTING (the user's ruling, 2026-11-30: "The ERVs feed their supply air into the return duct of the WSHP, so its conditioning
// impact is seen at the WSHP coil. If the WSHP is off, the ERV supply air migrates to the two return air zones"; asked how, "Switch by
// EMS"). EnergyPlus's stand-alone ERV supplies and exhausts ONE zone and cannot feed a return duct, so the switch stands in: while the
// unit runs, the ERV's air reaches the coil through an outdoor-air system on the unit (the ERV's core, its fans' power, a mixer and a
// controller at its rated flow); while the unit is off, stand-alone ERVs supply the return-air rooms, the shares typed. The unit's own
// vote (SetPoint control) says when it runs. MEASURED on the house (2026-11-30): the unit's path carried 95 % of the ERV's year; a unit
// that cycles its blower (Load control) carries outdoor air only while its blower runs — on the ADU 24 % of the ERV's air reached the
// room — so the approach is refused on any unit not under SetPoint control.
import type { SystemsRuling, HvacRuling } from "./bemDb.js";

export type ControlKind = "erv-routing" | "natural-ventilation";
export interface ControlBase { id: string; kind: ControlKind; label?: string; inForce: boolean }
/** the return-air rooms (zones the unit serves) and the share of the ERV's flow each takes while the unit is off */
export interface ErvRouting extends ControlBase { kind: "erv-routing"; unit: string; rooms: Array<{ zone: string; share: number }> }
/** NATURAL VENTILATION (the user's rulings, 2026-12-04): the engine's AvailabilityManager:HybridVentilation on the unit's air loop in its
 *  TEMPERATURE mode — the windows open and the unit forced off while the outdoor air is between the two limits and the control zone floats
 *  between its setpoints; each window that opens is a ZoneVentilation:WindandStackOpenArea at its area × the opening fraction */
export interface NaturalVentilation extends ControlBase {
  kind: "natural-ventilation";
  unit: string;
  /** the zone whose thermostat decides — one the unit serves with its T on */
  controlZone: string;
  /** the share of each opening window's area that is open, 0–1 — TYPED, no default (the user's ruling: no source states it) */
  openFraction: number | null;
  /** the outdoor dry-bulb range, °C; unset → the engine example's minimum (15 °C) and the control zone's cooling setpoint */
  outdoorMinC?: number | null;
  outdoorMaxC?: number | null;
  /** minutes the manager holds each state (the engine's anti-cycling); unset → 0, the engine's default (the user's ruling) */
  minHvacMinutes?: number | null;
  minVentMinutes?: number | null;
  /** rain closes the windows (the engine's default Yes) */
  rain?: boolean;
  /** a window TYPE ruled against the name rule (its label → opens) */
  operable?: Record<string, boolean>;
}
export type ControlApproach = ErvRouting | NaturalVentilation;
export interface ControlsRuling { approaches: ControlApproach[] }

export const CONTROL_KINDS: Array<{ kind: ControlKind; label: string; sub: string }> = [
  { kind: "erv-routing", label: "ERV routing", sub: "the ERV's air through the heat pump while it runs, into the return-air rooms while it is off — switched by the unit's own vote" },
  { kind: "natural-ventilation", label: "Natural ventilation", sub: "the windows that open are opened and the heat pump switched off while the outdoor air is in range and the control room floats between its setpoints — EnergyPlus's hybrid ventilation, temperature mode" },
];

/** THE NUMBERS STATED FOR NATURAL VENTILATION, each the engine's own example's: the hybrid manager's outdoor minimum, wind limit and rain
 *  (ExampleFiles/HybridVentilationControlGlobalSimple.idf), its two enthalpy limits — not read in temperature mode, but the engine refuses
 *  them unordered (SystemAvailabilityManager.cc: a Severe when the minimum is not below the maximum, and blank both read 0); an opening's
 *  indoor-minus-outdoor difference below which it closes and its height above the neutral plane (ExampleFiles/VentilationSimpleTest.idf) */
export const NATVENT_EXAMPLE = {
  outdoorMinC: 15, maxWindMs: 40, rain: true, minEnthalpyJkg: 20000, maxEnthalpyJkg: 30000,
  deltaTK: 1.0, heightDifferenceM: 1.0,
  cite: "the engine's HybridVentilationControlGlobalSimple.idf (the manager) and VentilationSimpleTest.idf (the openings)",
} as const;

/** THE CARD'S DEFAULTS (the user's ruling, 2026-12-04, on the measurement): the outdoor minimum 65 °F and the least times 60 min open /
 *  60 min running, in place of the engine example's 59 °F and the engine's 0. Measured on a copy of the user's house (HP-HOUSE, Great the
 *  control room, 25 % open): with no least time the manager chatters at the bottom of the band — open whenever the control room touches
 *  its heating setpoint, 59 °F air in with the unit held off — heating +398 kWh and 401 h of unmet heating; at 60 / 60 min and 65 °F
 *  heating +16, cooling −67, total −84 kWh, unmet heating 96 h. A typed value wins; the approach itself is the user's to add and switch on */
export const NATVENT_DEFAULT = {
  outdoorMinC: Number(((65 - 32) / 1.8).toFixed(4)), minVentMinutes: 60, minHvacMinutes: 60,
  cite: "the program's default, measured on a copy of the house 2026-12-04 (no least time: the windows chatter at the band's bottom edge)",
} as const;

/** A WINDOW THAT OPENS, read from the file's own type name (the glazedByName precedent): casement, awning, hung, slider, glider, hopper,
 *  tilt-turn open; fixed, direct glaze, picture, polygon units do not. A name that says neither does not open — said on the card */
export function windowOpensByName(name: string | null | undefined): boolean {
  const n = name ?? "";
  if (/fixed|direct[ _-]?glaze|picture|polygon/i.test(n)) return false;
  return /casement|awning|double[ _-]?hung|single[ _-]?hung|hung\b|slider|sliding|glider|hopper|tilt/i.test(n);
}
/** a window's TYPE label as the card lists it: the family:type part of the element's name (Revit appends ":<id>") */
export const windowTypeOf = (name: string | null | undefined): string => (name ?? "").replace(/:\d+$/, "");
/** whether a window opens: the user's ruling on its type, else the name rule */
export const windowOpens = (a: Pick<NaturalVentilation, "operable">, name: string | null | undefined): boolean => a.operable?.[windowTypeOf(name)] ?? windowOpensByName(name);

/** the routing an approach in force asks of a unit (its ruling id), with its rooms' shares summing to 1 */
export interface ErvRoute { approach: string; rooms: Record<string, number> }
/** natural ventilation as written on a unit (its ruling id): the manager's settings, the zones whose windows open, the opening fraction */
export interface NatVent {
  approach: string; label: string; controlZone: string; zones: string[]; openFraction: number;
  /** null = the control zone's cooling setpoint, read by the writer */
  outdoorMinC: number; outdoorMaxC: number | null;
  minHvacMinutes: number; minVentMinutes: number; rain: boolean;
  operable: Record<string, boolean>;
}

export interface ControlsResolved {
  /** per unit (ruling id): the ERV routing to write */
  ervRoutes: Map<string, ErvRoute>;
  /** per unit (ruling id): the natural ventilation to write */
  natVents: Map<string, NatVent>;
  /** per approach id: why it is not written (empty when it is) */
  refused: Map<string, string[]>;
  /** per approach id: what it writes, in words */
  notes: Map<string, string>;
}

const SHARE_TOL = 1e-3;

/** READ the approaches against the saved sheet's rulings: what each can write, what each cannot and why */
export function resolveControls(controls: ControlsRuling | undefined, systems: SystemsRuling | undefined): ControlsResolved {
  const out: ControlsResolved = { ervRoutes: new Map(), natVents: new Map(), refused: new Map(), notes: new Map() };
  const hvac: HvacRuling[] = systems?.hvac ?? [];
  for (const a of controls?.approaches ?? []) {
    const why: string[] = [];
    if (a.kind === "erv-routing") {
      const h = hvac.find((x) => x.id === a.unit);
      if (!h) why.push(`the unit "${a.unit}" is not on the saved SYSTEMS sheet`);
      else if (!h.wired) why.push(`${a.unit} is not a heat pump the generator writes (a component card)`);
      else {
        if (!h.wired.oa) why.push(`${a.unit} has no ERV: run an ERV card's supply outlet (Air out) to its OA ‹ on the SYSTEMS sheet`);
        else if (typeof h.wired.oa.core.fields?.nominal_supply_air_flow_rate !== "number") why.push(`${a.unit}'s ERV card states no rated flow`);
        if (h.wired.control !== "SetPoint") why.push(`${a.unit} is under ${h.wired.control ?? "Load"} control: its blower cycles with the compressor and an outdoor-air path carries air only while the blower runs (measured on the ADU, 2026-11-30: 24 % of its ERV's air reached the room) — the switch needs a unit under SetPoint control, whose vote says when it runs`);
        const served = new Set(h.wired.terminals.map((t) => t.zone));
        if (!a.rooms.length) why.push("no return-air room is named");
        for (const r of a.rooms) {
          if (!served.has(r.zone)) why.push(`${r.zone} is not a zone ${a.unit} serves`);
          if (!(r.share > 0)) why.push(`${r.zone}'s share is not above 0`);
        }
        const sum = a.rooms.reduce((t, r) => t + (r.share > 0 ? r.share : 0), 0);
        if (a.rooms.length && Math.abs(sum - 1) > SHARE_TOL) why.push(`the rooms' shares sum to ${sum.toFixed(3)}, not 1`);
        if (new Set(a.rooms.map((r) => r.zone)).size !== a.rooms.length) why.push("a room is named twice");
      }
      if (!why.length && a.inForce) {
        if (out.ervRoutes.has(a.unit)) why.push(`${a.unit}'s ERV is already routed by another approach in force`);
        else {
          out.ervRoutes.set(a.unit, { approach: a.id, rooms: Object.fromEntries(a.rooms.map((r) => [r.zone, r.share])) });
          out.notes.set(a.id, `${a.unit}'s ERV through its outdoor-air path while it runs; into ${a.rooms.map((r) => `${r.zone} ${(r.share * 100).toFixed(0)} %`).join(" · ")} while it is off`);
        }
      }
    }
    if (a.kind === "natural-ventilation") {
      const h = hvac.find((x) => x.id === a.unit);
      if (!h) why.push(`the unit "${a.unit}" is not on the saved SYSTEMS sheet`);
      else if (!h.wired) why.push(`${a.unit} is not a heat pump the generator writes (a component card)`);
      else {
        const controlled = h.wired.terminals.map((t) => t.zone).filter((z) => !(h.wired!.uncontrolled ?? []).includes(z));
        if (!a.controlZone) why.push("no control room is named — the one whose thermostat says when the windows may open");
        else if (!controlled.includes(a.controlZone)) why.push(`${a.controlZone} is not a zone ${a.unit} serves with its thermostat on`);
      }
      const f = a.openFraction;
      if (f === null || f === undefined) why.push("type the opening fraction — how much of each window that opens is open (no source states it for these windows)");
      else if (!(f > 0 && f <= 1)) why.push(`the opening fraction ${(f * 100).toFixed(0)} % is not above 0 and at most 100 %`);
      const lo = a.outdoorMinC ?? NATVENT_DEFAULT.outdoorMinC, hi = a.outdoorMaxC ?? null;
      if (hi !== null && !(lo < hi)) why.push(`the outdoor minimum ${lo.toFixed(1)} °C is not below the maximum ${hi.toFixed(1)} °C`);
      for (const [k, v] of [["the least time the heat pump runs", a.minHvacMinutes], ["the least time the windows stay open", a.minVentMinutes]] as const) if (v !== null && v !== undefined && !(v >= 0)) why.push(`${k} is below 0 minutes`);
      if (!why.length && a.inForce && h?.wired) {
        if (out.natVents.has(a.unit)) why.push(`${a.unit} already has natural ventilation from another approach in force`);
        else {
          const nv: NatVent = { approach: a.id, label: a.label || a.id, controlZone: a.controlZone, zones: h.wired.terminals.map((t) => t.zone), openFraction: f!, outdoorMinC: lo, outdoorMaxC: hi,
            minHvacMinutes: a.minHvacMinutes ?? NATVENT_DEFAULT.minHvacMinutes, minVentMinutes: a.minVentMinutes ?? NATVENT_DEFAULT.minVentMinutes, rain: a.rain ?? NATVENT_EXAMPLE.rain, operable: a.operable ?? {} };
          out.natVents.set(a.unit, nv);
          out.notes.set(a.id, `${a.unit} switched off and the windows that open in ${nv.zones.join(" · ")} opened to ${(f! * 100).toFixed(0)} % while the outdoor air is ${lo.toFixed(1)} °C to ${hi === null ? `${a.controlZone}'s cooling setpoint` : `${hi.toFixed(1)} °C`} and ${a.controlZone} floats between its setpoints${nv.rain ? ", closed in rain" : ""}${nv.minHvacMinutes || nv.minVentMinutes ? ` · held ${nv.minVentMinutes} min open / ${nv.minHvacMinutes} min running` : ""}`);
        }
      }
    }
    if (why.length) out.refused.set(a.id, why);
  }
  return out;
}

/** an approach's id: its kind and a number not yet used */
export function newApproachId(controls: ControlsRuling | undefined, kind: ControlKind): string {
  const used = new Set((controls?.approaches ?? []).map((a) => a.id));
  for (let i = 1; ; i++) if (!used.has(`${kind}-${i}`)) return `${kind}-${i}`;
}

/** equal shares over the rooms named (the return grilles are one product in the house's file — no size states a split) */
export const equalShares = (zones: string[]): Array<{ zone: string; share: number }> => zones.map((zone) => ({ zone, share: Number((1 / zones.length).toFixed(6)) }));
