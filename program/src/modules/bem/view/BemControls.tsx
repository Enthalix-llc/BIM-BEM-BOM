// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE CONTROLS TAB (2026-11-30, the user: "We need to create a control tab where we can create control approaches for systems"). The
// column: the approaches as cards, each with its "in force" switch (every approach governs every run — the user's ruling the same
// day), what it writes or why it cannot, staged and applied with one counted button like every other tab. An approach reads the SAVED
// SYSTEMS sheet (its units, their zones, their ERVs); nothing here edits the sheet. The first approach is ERV ROUTING (controls.ts).
import { useMemo, useState } from "react";
import type { BemLedger, HvacRuling } from "../core/bemDb.js";
import { CONTROL_KINDS, resolveControls, newApproachId, equalShares, type ControlsRuling, type ControlApproach, type ControlKind, type ErvRouting } from "../core/controls.js";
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

export function BemControls(p: { ledger: BemLedger | null; stage: ControlsRuling; onStage: (c: ControlsRuling) => void; onApply: () => void; onRevert: () => void; busy: boolean; sheetStaged: boolean }): React.ReactElement {
  const applied = p.ledger?.controls ?? EMPTY;
  const pending = controlsPending(p.stage, applied);
  const read = useMemo(() => resolveControls(p.stage, p.ledger?.systems), [p.stage, p.ledger?.systems]);
  const units: HvacRuling[] = (p.ledger?.systems?.hvac ?? []).filter((h) => !!h.wired);
  const [kind, setKind] = useState<ControlKind>("erv-routing");
  const put = (a: ControlApproach): void => p.onStage({ approaches: p.stage.approaches.map((x) => (x.id === a.id ? a : x)) });
  const add = (): void => {
    const id = newApproachId(p.stage, kind);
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
