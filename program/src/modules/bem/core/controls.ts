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

export type ControlKind = "erv-routing";
export interface ControlBase { id: string; kind: ControlKind; label?: string; inForce: boolean }
/** the return-air rooms (zones the unit serves) and the share of the ERV's flow each takes while the unit is off */
export interface ErvRouting extends ControlBase { kind: "erv-routing"; unit: string; rooms: Array<{ zone: string; share: number }> }
export type ControlApproach = ErvRouting;
export interface ControlsRuling { approaches: ControlApproach[] }

export const CONTROL_KINDS: Array<{ kind: ControlKind; label: string; sub: string }> = [
  { kind: "erv-routing", label: "ERV routing", sub: "the ERV's air through the heat pump while it runs, into the return-air rooms while it is off — switched by the unit's own vote" },
];

/** the routing an approach in force asks of a unit (its ruling id), with its rooms' shares summing to 1 */
export interface ErvRoute { approach: string; rooms: Record<string, number> }

export interface ControlsResolved {
  /** per unit (ruling id): the ERV routing to write */
  ervRoutes: Map<string, ErvRoute>;
  /** per approach id: why it is not written (empty when it is) */
  refused: Map<string, string[]>;
  /** per approach id: what it writes, in words */
  notes: Map<string, string>;
}

const SHARE_TOL = 1e-3;

/** READ the approaches against the saved sheet's rulings: what each can write, what each cannot and why */
export function resolveControls(controls: ControlsRuling | undefined, systems: SystemsRuling | undefined): ControlsResolved {
  const out: ControlsResolved = { ervRoutes: new Map(), refused: new Map(), notes: new Map() };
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
