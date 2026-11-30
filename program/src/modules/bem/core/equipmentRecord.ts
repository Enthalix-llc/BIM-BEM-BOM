// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE EQUIPMENT RECORD (user, 2026-11-23: "The unit exists (otherwise how could it be calibrated), so each system component should be
// defined … to avoid auto resizing for accuracy"; 2026-11-30: "We need to record the correct equipment models in IDF"). A record is the
// installed unit's own published numbers — the maker's tables as printed, the ratings, the nameplate — kept in the PROJECT's library
// (library/equipment.json), never in the program: a maker's data is the user's to hold (the 2026-11-07 ruling). A card names its record
// (`fields.equipment = <key>`) and the generator writes the unit from it in place of the engine's autosizing.
//
// The file is read here and checked; a record that cannot be used is NAMED with the reason, never silently dropped. The records join the
// model's library as objects of the class EQUIPMENT_CLASS (their JSON the one field), so an Apply commits the records the build read into
// idf.db's model_library like every other library object — the model is built from idf.db alone and the record travels with it.
import type { IdfObject } from "./idfLib.js";

export const EQUIPMENT_FILE = "equipment.json";
export const EQUIPMENT_FORMAT = "bim-bem-bom equipment 1";
/** the library class a record rides in (not an EnergyPlus class: never written into the IDF) */
export const EQUIPMENT_CLASS = "BIM-BEM-BOM:EquipmentRecord";

export interface EquipmentSource { title: string; doc?: string; edition?: string; url?: string; pages?: string }
export interface HeatingRow { ewtF: number; gpm: number; cfm: number; hcMbh: number; kw: number; heMbh?: number; cop?: number }
export interface CoolingRow { ewtF: number; gpm: number; cfm: number; tcMbh: number; scMbh: number; kw: number; hrMbh?: number; eer?: number }
export interface WahpSpeed { label: string; page?: number; heating: HeatingRow[]; cooling: CoolingRow[]; airflowTable?: number }
export interface EatHeating { eatF: number; cap: number; power: number }
export interface EatCooling { ewbF: number; cap: number; power: number }
export interface AirflowRow { cfmPerTon: number; pct: number; cool: { tc: number; sc: number; power: number }; heat: { hc: number; power: number } }
export interface WahpRecord {
  key: string; kind: "water-to-air-heat-pump"; make: string; model: string; series?: string; refrigerant?: string; tons?: number;
  sources: EquipmentSource[];
  /** the published speeds, lowest first: each a performance table at the maker's rated entering air (cooling 80/67 °F, heating 70 °F) */
  speeds: WahpSpeed[];
  eatHeating: EatHeating[]; eatCooling: EatCooling[];
  airflow?: Array<{ scope: string; rows: AirflowRow[] }>;
  /** the maker's "kW = total power unit input": the tables' power includes the blower */
  powerIncludesBlower?: boolean;
  /** the maker's "normal entering water" (°F, its operating limits) — the temperature curves are fitted inside it; the engine holds a
   *  curve at its end values outside */
  normalWaterF?: { cooling: [number, number]; heating: [number, number] };
  /** how the blower's share is taken out of the tables' power — the user's ruling for this unit */
  blowerSplit?: { method: "iso13256"; espIn: number; atCfm: number; ruledBy?: string };
  blower?: { type: string; motorW?: number; maxEspIn?: number; settingsCfm?: number[] };
  /** a lowest capacity below the published tables, stated (never published): the fraction of the top speed, who stated it */
  lowest?: { fraction: number; statedBy: string; airflowTable?: number };
  rating?: unknown; nameplate?: unknown;
}
export interface PumpRecord { key: string; kind: "pump"; make: string; model: string; count: number; control: "variable" | "constant"; each: { minW: number; maxW: number; minA?: number; maxA?: number; volts?: number; phase?: number }; sources: EquipmentSource[] }
export interface ErvRecord { key: string; kind: "erv"; make: string; model: string; heating: Array<{ cfm: number; w: number; sre: number; asre?: number; nmt?: number }>; cooling?: Array<{ cfm: number; w: number; tre: number; atre?: number }>; conditions?: string; sources: EquipmentSource[] }
export interface HpwhRecord { key: string; kind: "heat-pump-water-heater"; make: string; model: string; gal: number; compressorW: number; ratedAirF: number; ratedRh?: number; ratedWaterF: number; heatOutputW?: number; heatOutputPoint?: string; elementW?: number; uef?: number; airCfm?: number; sources: EquipmentSource[] }
export interface ElectricWhRecord { key: string; kind: "electric-water-heater"; make: string; model: string; gal: number; elementW: number; sources: EquipmentSource[] }
export type EquipmentRecord = WahpRecord | PumpRecord | ErvRecord | HpwhRecord | ElectricWhRecord;
export const EQUIPMENT_KINDS = ["water-to-air-heat-pump", "pump", "erv", "heat-pump-water-heater", "electric-water-heater"] as const;

/** the record's name in words: make and model */
export const recordWords = (r: EquipmentRecord): string => `${r.make} ${r.model}`;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** what is wrong with a record, in words — empty when it can be used */
export function recordProblems(r: EquipmentRecord): string[] {
  const p: string[] = [];
  if (!r.key) p.push("no key");
  if (!r.make || !r.model) p.push("no make or model");
  if (r.kind === "water-to-air-heat-pump") {
    if (!r.speeds?.length) p.push("no performance table");
    r.speeds?.forEach((s, i) => {
      if (!s.heating?.length) p.push(`speed ${i + 1} (${s.label}) has no heating rows`);
      if (!s.cooling?.length) p.push(`speed ${i + 1} (${s.label}) has no cooling rows`);
      for (const h of s.heating ?? []) if (![h.ewtF, h.gpm, h.cfm, h.hcMbh, h.kw].every(isNum) || h.kw <= 0) { p.push(`speed ${i + 1} has a heating row without its numbers`); break; }
      for (const c of s.cooling ?? []) if (![c.ewtF, c.gpm, c.cfm, c.tcMbh, c.scMbh, c.kw].every(isNum) || c.kw <= 0) { p.push(`speed ${i + 1} has a cooling row without its numbers`); break; }
    });
    if (!r.eatHeating?.length || !r.eatCooling?.length) p.push("no entering-air correction tables");
    if (r.powerIncludesBlower && !r.blowerSplit) p.push("its power includes the blower and no rule takes the blower out (blowerSplit)");
    if (r.lowest && !(r.lowest.fraction > 0 && r.lowest.fraction < 1)) p.push("its stated lowest capacity is not a fraction between 0 and 1");
  } else if (r.kind === "pump") {
    if (!(r.count >= 1) || !isNum(r.each?.maxW)) p.push("no pump count or power");
  } else if (r.kind === "erv") {
    if (!r.heating?.length) p.push("no rated rows");
  } else if (r.kind === "heat-pump-water-heater") {
    if (![r.gal, r.compressorW, r.ratedAirF, r.ratedWaterF].every(isNum)) p.push("no tank volume, compressor power or rating point");
  } else if (r.kind === "electric-water-heater") {
    if (![r.gal, r.elementW].every(isNum)) p.push("no tank volume or element power");
  } else p.push(`kind "${(r as { kind?: string }).kind}" is not one the program reads (${EQUIPMENT_KINDS.join(", ")})`);
  return p;
}

export interface EquipmentFile { records: EquipmentRecord[]; refused: Array<{ key: string; why: string }>; problem: string | null }

/** the project's equipment.json, read and checked; a missing file is an empty library, never an error */
export function readEquipmentFile(text: string | null): EquipmentFile {
  if (!text) return { records: [], refused: [], problem: null };
  let j: unknown;
  try { j = JSON.parse(text); } catch (e) { return { records: [], refused: [], problem: `not JSON: ${(e as Error).message}` }; }
  const o = j as { format?: string; records?: unknown[] };
  if (o.format !== EQUIPMENT_FORMAT) return { records: [], refused: [], problem: `format "${o.format ?? "none"}" is not "${EQUIPMENT_FORMAT}"` };
  const records: EquipmentRecord[] = [], refused: Array<{ key: string; why: string }> = [];
  const seen = new Set<string>();
  for (const x of o.records ?? []) {
    const r = x as EquipmentRecord;
    const p = recordProblems(r);
    if (r.key && seen.has(r.key)) p.push("a second record with this key");
    if (p.length) { refused.push({ key: r.key ?? "(no key)", why: p.join("; ") }); continue; }
    seen.add(r.key); records.push(r);
  }
  return { records, refused, problem: null };
}

/** a record as a library object (the JSON its one field) — so an Apply commits it into idf.db with the rest of the library */
export const recordObject = (r: EquipmentRecord): IdfObject => ({ cls: EQUIPMENT_CLASS, name: r.key, fields: [r.key, JSON.stringify(r)], file: EQUIPMENT_FILE, note: null });
/** ONE record by its key — only the record found is READ (its fields), so a commit holds the records the build used, not every one */
export function recordOf(objects: ReadonlyArray<IdfObject>, key: string): EquipmentRecord | null {
  const o = objects.find((x) => x.cls === EQUIPMENT_CLASS && x.name === key);
  if (!o) return null;
  try { return JSON.parse(o.fields[1] ?? "") as EquipmentRecord; } catch { return null; }
}
/** the keys and words of every record a library holds — names only, nothing read (the card's select) */
export const recordKeys = (objects: ReadonlyArray<IdfObject>): string[] => objects.filter((x) => x.cls === EQUIPMENT_CLASS).map((x) => x.name);
/** the card field that names a record */
export const EQUIPMENT_FIELD = "equipment";
/** which record kinds a card's class takes */
export function kindsForClass(cls: string): EquipmentRecord["kind"][] {
  if (/^AirLoopHVAC:Unitary/.test(cls)) return ["water-to-air-heat-pump"];
  if (/^Pump:/.test(cls)) return ["pump"];
  if (/^HeatExchanger:AirToAir|EnergyRecoveryVentilator/.test(cls)) return ["erv"];
  if (/HeatPump.*Water|hpwh/i.test(cls)) return ["heat-pump-water-heater"];
  if (/WaterHeater/.test(cls)) return ["electric-water-heater", "heat-pump-water-heater"];
  return [];
}
