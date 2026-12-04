// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE CONTROLS TAB (2026-11-30, the user: "We need to create a control tab where we can create control approaches for systems"). The
// column: the approaches as cards, each with its "in force" switch (every approach governs every run — the user's ruling the same
// day), what it writes or why it cannot, staged and applied with one counted button like every other tab. An approach reads the SAVED
// SYSTEMS sheet (its units, their zones, their ERVs); nothing here edits the sheet. The first approach is ERV ROUTING (controls.ts).
import { useMemo, useState } from "react";
import type { BemLedger, HvacRuling } from "../core/bemDb.js";
import { CONTROL_KINDS, resolveControls, newApproachId, equalShares, windowOpensByName, windowTypeOf, NATVENT_EXAMPLE, NATVENT_DEFAULT, type ControlsRuling, type ControlApproach, type ControlKind, type ErvRouting, type NaturalVentilation } from "../core/controls.js";
import { compiledZones } from "../core/assembly.js";
import { Step, NumInput, srcClass } from "./bemUi.js";

const EMPTY: ControlsRuling = { approaches: [] };

/** how many approaches the stage changes against what is applied */
export function controlsPending(stage: ControlsRuling, applied: ControlsRuling | undefined): number {
  const a = new Map((applied ?? EMPTY).approaches.map((x) => [x.id, JSON.stringify(x)]));
  const s = new Map(stage.approaches.map((x) => [x.id, JSON.stringify(x)]));
  let n = 0;
  for (const [id, j] of s) if (a.get(id) !== j) n++;
  for (const id of a.keys()) if (!s.has(id)) n++;
  return n;
}

/** an exterior window as the model places it: its name (the file's type and id) and the room it opens from */
export interface ControlWindow { name: string; room: string | null }

export function BemControls(p: { ledger: BemLedger | null; stage: ControlsRuling; onStage: (c: ControlsRuling) => void; onApply: () => void; onRevert: () => void; busy: boolean; sheetStaged: boolean; imperial: boolean; windows: ControlWindow[] }): React.ReactElement {
  const applied = p.ledger?.controls ?? EMPTY;
  const pending = controlsPending(p.stage, applied);
  const read = useMemo(() => resolveControls(p.stage, p.ledger?.systems), [p.stage, p.ledger?.systems]);
  const units: HvacRuling[] = (p.ledger?.systems?.hvac ?? []).filter((h) => !!h.wired);
  const [kind, setKind] = useState<ControlKind>("erv-routing");
  const put = (a: ControlApproach): void => p.onStage({ approaches: p.stage.approaches.map((x) => (x.id === a.id ? a : x)) });
  // the windows by zone of the SAVED sheet: each room's Zone card (its name rule, compiledZones), else the room itself
  const roomZone = useMemo(() => { const asm = p.ledger?.systems?.assembly; return asm ? compiledZones(asm, [...new Set(p.windows.map((w) => w.room).filter((r): r is string => !!r))]).roomZone : {}; }, [p.ledger?.systems?.assembly, p.windows]);
  const add = (): void => {
    const id = newApproachId(p.stage, kind);
    if (kind === "natural-ventilation") {
      // the first unit under SetPoint control, else the first; the control room its first zone with a thermostat; no opening fraction
      // (the user's ruling: typed, no default); NOT in force — an option the user switches on (their ruling, 2026-12-04: "don't use
      // automatically on the house file")
      const unit = units.find((h) => h.wired?.control === "SetPoint") ?? units[0];
      const zs = unit?.wired ? unit.wired.terminals.map((t) => t.zone).filter((z) => !(unit.wired!.uncontrolled ?? []).includes(z)) : [];
      const a: NaturalVentilation = { id, kind: "natural-ventilation", label: "Natural ventilation", unit: unit?.id ?? "", controlZone: zs[0] ?? "", openFraction: null, inForce: false };
      p.onStage({ approaches: [...p.stage.approaches, a] });
      return;
    }
    // the first unit with an ERV under SetPoint control, else the first with an ERV — the rooms left for the user to name
    const unit = units.find((h) => h.wired?.oa && h.wired.control === "SetPoint") ?? units.find((h) => h.wired?.oa) ?? units[0];
    const a: ErvRouting = { id, kind: "erv-routing", label: "ERV routing", unit: unit?.id ?? "", rooms: [], inForce: true };
    p.onStage({ approaches: [...p.stage.approaches, a] });
  };
  return (
    <div className="bemControls">
      <Step head="control approaches" tip="Each approach is written into the model with the engine's own objects — an availability, a setpoint, a schedule switched by an EMS program — and applies to every run while it is in force. One that cannot be written says why here and in RUN's checks; nothing is dropped silently. The review behind them: references/energyplus-controls.md.">
        {p.sheetStaged && <div className="src-warn">the SYSTEMS sheet has changes not saved — the approaches read the saved sheet</div>}
        {!p.stage.approaches.length && <div className="muted">no approach — the model runs on what the SYSTEMS sheet and ZONES state</div>}
        {!units.length && <div className="src-warn">the saved SYSTEMS sheet has no heat pump the generator writes — a template card (e.g. a water-to-air heat pump from the template shelf) takes no approach; right-click it on SYSTEMS › Change to … Unitary system, then Save</div>}
        {p.stage.approaches.map((a) => {
          const why = read.refused.get(a.id) ?? [], note = read.notes.get(a.id);
          return (
            <div key={a.id} className={`ctlCard${why.length ? " refused" : ""}`}>
              <div className="ctlHead">
                <input className="ctlLabel" value={a.label ?? ""} placeholder={a.id} onChange={(e) => put({ ...a, label: e.target.value })} title="the approach's name — RUN's checks and the settings name it" />
                <label title="in force: the approach is written into every run; off: kept here, written nowhere"><input type="checkbox" checked={a.inForce} onChange={(e) => put({ ...a, inForce: e.target.checked })} /> in force</label>
                <button className="chip" onClick={() => p.onStage({ approaches: p.stage.approaches.filter((x) => x.id !== a.id) })} title="remove this approach">×</button>
              </div>
              <div className="muted">{CONTROL_KINDS.find((k) => k.kind === a.kind)?.sub}</div>
              {a.kind === "erv-routing" && <ErvRoutingCard a={a} units={units} onChange={put} />}
              {a.kind === "natural-ventilation" && <NaturalVentCard a={a} units={units} onChange={put} imperial={p.imperial} windows={p.windows} roomZone={roomZone} />}
              {why.length > 0 && <div className="src-warn">{a.inForce ? "not written" : "would not be written"}: {why.join(" · ")}</div>}
              {!why.length && a.inForce && note && <div className={srcClass("user")}>writes: {note}</div>}
              {!a.inForce && !why.length && <div className="muted">not in force — written nowhere</div>}
            </div>
          );
        })}
        <div className="ctlAdd">
          <select value={kind} onChange={(e) => setKind(e.target.value as ControlKind)} title="the kind of approach to add">
            {CONTROL_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <button onClick={add} disabled={!units.length} title={units.length ? "add an approach of this kind" : "the saved SYSTEMS sheet has no heat pump the generator writes"}>add</button>
        </div>
        <div className="applyRow">
          <button className="apply" disabled={pending === 0 || p.busy} onClick={p.onApply} title="the staged approaches go to the BEM ledger and the model is rebuilt; RUN says the model moved">
            {pending === 0 ? "✓ applied — nothing staged" : `Apply ${pending} change${pending > 1 ? "s" : ""}`}
          </button>
          {pending > 0 && <button onClick={p.onRevert}>revert</button>}
        </div>
      </Step>
    </div>
  );
}

/** ERV ROUTING: the unit (its ERV's air through it while it runs) and the return-air rooms with their shares (the ERV's air while it is off) */
function ErvRoutingCard(p: { a: ErvRouting; units: HvacRuling[]; onChange: (a: ErvRouting) => void }): React.ReactElement {
  const { a } = p;
  const unit = p.units.find((h) => h.id === a.unit);
  const zones = unit?.wired?.terminals.map((t) => t.zone) ?? [];
  const share = new Map(a.rooms.map((r) => [r.zone, r.share]));
  const setRooms = (rooms: Array<{ zone: string; share: number }>): void => p.onChange({ ...a, rooms });
  const toggle = (z: string, on: boolean): void => {
    const names = on ? [...a.rooms.map((r) => r.zone), z] : a.rooms.map((r) => r.zone).filter((x) => x !== z);
    setRooms(equalShares(names));   // a room added or taken out re-shares equally; a share typed afterwards stands
  };
  return (
    <div className="ctlBody">
      <label>unit <select value={a.unit} onChange={(e) => p.onChange({ ...a, unit: e.target.value, rooms: [] })} title="the heat pump whose ERV is routed — its ERV card runs to its OA ‹ on the SYSTEMS sheet">
        {!unit && <option value={a.unit}>{a.unit || "—"}</option>}
        {p.units.map((h) => <option key={h.id} value={h.id}>{h.id}{h.wired?.oa ? "" : " (no ERV)"}{h.wired?.control && h.wired.control !== "SetPoint" ? ` · ${h.wired.control} control` : ""}</option>)}
      </select></label>
      <div className="muted">while {a.unit || "the unit"} runs, the ERV's air goes through its outdoor-air path to the coil; while it is off, into the return-air rooms:</div>
      {zones.map((z) => (
        <div key={z} className="ctlRoom">
          <label><input type="checkbox" checked={share.has(z)} onChange={(e) => toggle(z, e.target.checked)} /> {z}</label>
          {share.has(z) && <span><NumInput value={Number(((share.get(z) ?? 0) * 100).toFixed(1))} digits={1} min={0} max={100} onValue={(v) => setRooms(a.rooms.map((r) => (r.zone === z ? { ...r, share: v === null ? 0 : v / 100 } : r)))} /> %</span>}
        </div>
      ))}
      {a.rooms.length > 1 && <button className="chip" onClick={() => setRooms(equalShares(a.rooms.map((r) => r.zone)))} title="equal shares — the house's return grilles are one product, the file states no size">equal shares</button>}
    </div>
  );
}

/** NATURAL VENTILATION (the user's rulings, 2026-12-04): the unit the windows switch off, the room whose thermostat decides, the opening
 *  fraction (typed — no default), the outdoor range (blank: 65 °F, the program's default, and the control room's cooling setpoint), rain, the
 *  manager's least times (blank: 60 min each, the program's default — measured), and the window types in the unit's zones — each opens by its name, or as ruled here */
function NaturalVentCard(p: { a: NaturalVentilation; units: HvacRuling[]; onChange: (a: NaturalVentilation) => void; imperial: boolean; windows: ControlWindow[]; roomZone: Record<string, string> }): React.ReactElement {
  const { a } = p;
  const unit = p.units.find((h) => h.id === a.unit);
  const zones = unit?.wired?.terminals.map((t) => t.zone) ?? [];
  const controlled = zones.filter((z) => !(unit?.wired?.uncontrolled ?? []).includes(z));
  const F = p.imperial ? "°F" : "°C";
  const tIn = (c: number | null | undefined): number | null => (c === null || c === undefined ? null : Number((p.imperial ? c * 9 / 5 + 32 : c).toFixed(1)));
  const tOut = (v: number | null): number | null => (v === null ? null : p.imperial ? Number(((v - 32) * 5 / 9).toFixed(3)) : v);
  // the window types in the unit's zones, counted
  const zs = new Set(zones);
  const types = new Map<string, number>();
  for (const w of p.windows) { const z = w.room ? p.roomZone[w.room] ?? w.room : null; if (z && zs.has(z)) types.set(windowTypeOf(w.name), (types.get(windowTypeOf(w.name)) ?? 0) + 1); }
  const opensOf = (t: string): boolean => a.operable?.[t] ?? windowOpensByName(t);
  const nOpen = [...types].reduce((n, [t, c]) => n + (opensOf(t) ? c : 0), 0);
  const setOp = (t: string, on: boolean): void => { const o = { ...(a.operable ?? {}) }; if (on === windowOpensByName(t)) delete o[t]; else o[t] = on; p.onChange({ ...a, operable: Object.keys(o).length ? o : undefined }); };
  const num = (k: "minHvacMinutes" | "minVentMinutes", v: number | null): void => p.onChange({ ...a, [k]: v });
  return (
    <div className="ctlBody">
      <label>unit <select value={a.unit} onChange={(e) => p.onChange({ ...a, unit: e.target.value, controlZone: "" })} title="the heat pump switched off while the windows are open">
        {!unit && <option value={a.unit}>{a.unit || "—"}</option>}
        {p.units.map((h) => <option key={h.id} value={h.id}>{h.id}{h.wired?.control ? ` · ${h.wired.control} control` : ""}</option>)}
      </select></label>
      <label>control room <select value={a.controlZone} onChange={(e) => p.onChange({ ...a, controlZone: e.target.value })} title="the zone whose thermostat says when the windows may open: while it floats between its heating and cooling setpoints (EnergyPlus's temperature mode)">
        {!controlled.includes(a.controlZone) && <option value={a.controlZone}>{a.controlZone || "—"}</option>}
        {controlled.map((z) => <option key={z} value={z}>{z}</option>)}
      </select></label>
      <div className="ctlRoom"><span>opening fraction</span><span><NumInput className={srcClass(a.openFraction === null ? "code-default" : "user")} value={a.openFraction === null ? null : Number((a.openFraction * 100).toFixed(1))} placeholder="type it" digits={1} min={0} max={100}
        onValue={(v) => p.onChange({ ...a, openFraction: v === null ? null : v / 100 })} title="how much of each window that opens is open — no source states it for these windows, so it is yours to type" /> %</span></div>
      <div className="ctlRoom"><span>outdoor from</span><span><NumInput className={srcClass(a.outdoorMinC === null || a.outdoorMinC === undefined ? "code-default" : "user")} value={tIn(a.outdoorMinC)} placeholder={String(tIn(NATVENT_DEFAULT.outdoorMinC))} digits={1}
        onValue={(v) => p.onChange({ ...a, outdoorMinC: tOut(v) })} title={`below this outdoor temperature the windows stay shut — blank: ${tIn(NATVENT_DEFAULT.outdoorMinC)} ${F}, ${NATVENT_DEFAULT.cite} (the engine's example opens from ${tIn(NATVENT_EXAMPLE.outdoorMinC)} ${F})`} /> to <NumInput className={srcClass(a.outdoorMaxC === null || a.outdoorMaxC === undefined ? "code-default" : "user")} value={tIn(a.outdoorMaxC)} placeholder={`${a.controlZone || "the room"}'s cooling setpoint`} digits={1}
        onValue={(v) => p.onChange({ ...a, outdoorMaxC: tOut(v) })} title="above this outdoor temperature the windows stay shut — blank: the control room's cooling setpoint (ZONES)" /> {F}</span></div>
      <label title="closes the windows while the weather file marks rain (the engine's default)"><input type="checkbox" checked={a.rain ?? NATVENT_EXAMPLE.rain} onChange={(e) => p.onChange({ ...a, rain: e.target.checked })} /> close in rain</label>
      <div className="ctlRoom"><span>least time open / running</span><span><NumInput className={srcClass(a.minVentMinutes === null || a.minVentMinutes === undefined ? "code-default" : "user")} value={a.minVentMinutes ?? null} placeholder={String(NATVENT_DEFAULT.minVentMinutes)} digits={0} min={0} onValue={(v) => num("minVentMinutes", v)} title={`once open, the windows stay open at least this long — blank: ${NATVENT_DEFAULT.minVentMinutes} min, ${NATVENT_DEFAULT.cite} (the engine's own default is 0)`} /> / <NumInput className={srcClass(a.minHvacMinutes === null || a.minHvacMinutes === undefined ? "code-default" : "user")} value={a.minHvacMinutes ?? null} placeholder={String(NATVENT_DEFAULT.minHvacMinutes)} digits={0} min={0} onValue={(v) => num("minHvacMinutes", v)} title={`once back on, the heat pump runs at least this long — blank: ${NATVENT_DEFAULT.minHvacMinutes} min, ${NATVENT_DEFAULT.cite} (the engine's own default is 0)`} /> min</span></div>
      <div className="muted">each opening closes when it is not {p.imperial ? "1.8 °F" : "1 °C"} cooler outside than inside or the room falls to its heating setpoint ({NATVENT_EXAMPLE.cite}) · while the windows are open the ERV keeps running</div>
      <div className="muted">windows in {zones.join(" · ") || "the unit's zones"}: {nOpen} open of {[...types.values()].reduce((x, y) => x + y, 0)}</div>
      {[...types].sort((x, y) => x[0].localeCompare(y[0])).map(([t, c]) => (
        <div key={t} className="ctlRoom"><label title={a.operable?.[t] !== undefined ? "your ruling — the name rule says otherwise" : "read from the window's type name"}>
          <input type="checkbox" checked={opensOf(t)} onChange={(e) => setOp(t, e.target.checked)} /> <span className={a.operable?.[t] !== undefined ? srcClass("user") : ""}>{t}</span></label><span className="muted">{c}</span></div>
      ))}
    </div>
  );
}
