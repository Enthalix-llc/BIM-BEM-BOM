// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Enthalix LLC
//
// THE STATED FIT (step 4 of the equipment plan, 2026-11-30): a water-to-air heat pump's published tables turned into what EnergyPlus's
// variable-speed water-to-air coils read — per speed a reference capacity, sensible heat ratio, COP, air and water flow, and six curves.
// Pure and the same in the app and the gate. Every rule is stated here, and every curve carries the worst residual against the points it
// was fitted to:
//
//   THE ENGINE'S RATED POINT. Coil:*:WaterToAirHeatPump:VariableSpeedEquationFit normalises every speed's curves at fixed conditions
//   (VariableSpeedCoils.cc): cooling 80 °F DB / 67 °F WB entering air and 85 °F entering water; heating 70 °F entering air and 70 °F
//   entering water. A speed's reference capacity and COP are read there from the table — cooling interpolated between the 80 and 90 °F
//   rows, heating the 70 °F row — at the speed's reference flows (the table's highest airflow and water flow).
//   GROSS, NOT NET. The maker's tables state the unit's capacity with its blower running and "kW = total power unit input"; EnergyPlus
//   models the coil and the fan apart. The blower's power is taken out by the record's rule (blowerSplit) — today the ISO 13256-1
//   allowance, P = (cfm × 0.472 L/s) × ESP / 0.3 with ESP = espIn at atCfm, falling with the square of the airflow (a fixed duct): the
//   fan's heat is added to the cooling capacity and taken from the heating capacity, and its power taken from the unit's.
//   TEMPERATURE CURVES (biquadratic). The tables vary the entering water only, at one entering air; the maker's entering-air correction
//   tables give the air's effect. The points are their product, the corrections applied to the net values the maker states, then made
//   gross; the curve is fitted by least squares and scaled to exactly 1 at the engine's rated point.
//   Inside the maker's NORMAL ENTERING WATER (record.normalWaterF) when the record states it — the start-up extremes of the tables
//   (30 or 120 °F) are left to the curve's limits, where the engine holds it at its end value.
//   AIRFLOW CURVES (quadratic): the maker's airflow correction table (per cfm per ton of cooling, 400 = 100 %), re-referenced to the
//   speed's own airflow.
//   WATER-FLOW CURVES (quadratic): the table's flows at the rated entering water.
//   A STATED LOWEST SPEED (record.lowest — never published): the top speed's capacity times the stated fraction, at the COP and sensible
//   ratio of the lowest PUBLISHED speed (no efficiency gain claimed below it), its curves that speed's, its air and water flows scaled with
//   capacity from the lowest published speed's.
import type { WahpRecord, CoolingRow, HeatingRow, AirflowRow } from "./equipmentRecord.js";

export const MBH_W = 293.07107;
export const CFM_M3S = 0.00047194745;
export const GPM_M3S = 6.30901964e-5;
const IN_WG_PA = 249.08891;
const fToC = (f: number): number => (f - 32) / 1.8;
/** the engine's rated points for the variable-speed water-to-air coils (VariableSpeedCoils.cc RatedInlet*) */
export const VS_RATED = { coolWbF: 67, coolWaterF: 85, heatDbF: 70, heatWaterF: 70 } as const;
const RATED_C = { coolWb: 19.4444, coolWater: 29.4444, heatDb: 21.1111, heatWater: 21.1111 } as const;
export const ISO_FAN_EFFICIENCY = 0.3;

export interface FittedCurve { cls: "Curve:Biquadratic" | "Curve:Quadratic"; name: string; c: number[]; xMin: number; xMax: number; yMin?: number; yMax?: number; worst: number; worstAt: number[]; rms: number; points: number; words: string }
export interface CoilSpeed { capW: number; shr?: number; cop: number; airM3s: number; waterM3s: number; capFT: string; capFAir: string; capFWater: string; eirFT: string; eirFAir: string; eirFWater: string; label: string; stated?: string }
export interface WahpFit {
  key: string;
  cooling: CoilSpeed[]; heating: CoilSpeed[];
  curves: FittedCurve[];
  /** the blower as the rule states it: the most air the unit moves, the pressure there, the efficiency the rule assumes */
  fan: { maxM3s: number; maxCfm: number; pressurePa: number; efficiency: number; minFraction: number; words: string };
  supply: { coolingM3s: number; heatingM3s: number; noLoadM3s: number };
  notes: string[]; refused: string[];
}

/** the blower's power by the record's rule (W) at an airflow (cfm) */
export function blowerW(r: WahpRecord, cfm: number): number {
  const s = r.blowerSplit;
  if (!s) return 0;
  const esp = s.espIn * IN_WG_PA * (cfm / s.atCfm) ** 2;
  return (cfm * CFM_M3S * 1000) * esp / 300;
}

/** least squares: the coefficients minimising Σ(row·c − y)², by the normal equations and Gaussian elimination with partial pivoting */
export function leastSquares(rows: number[][], y: number[]): number[] | null {
  const n = rows[0]?.length ?? 0;
  if (!n || rows.length < n) return null;
  const a = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  rows.forEach((r, k) => { for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) a[i]![j]! += r[i]! * r[j]!; a[i]![n]! += r[i]! * y[k]!; } });
  for (let col = 0; col < n; col++) {
    let p = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(a[i]![col]!) > Math.abs(a[p]![col]!)) p = i;
    if (Math.abs(a[p]![col]!) < 1e-14) return null;
    [a[col], a[p]] = [a[p]!, a[col]!];
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const f = a[i]![col]! / a[col]![col]!;
      for (let j = col; j <= n; j++) a[i]![j]! -= f * a[col]![j]!;
    }
  }
  return a.map((r, i) => r[n]! / r[i]!);
}
const biq = (c: number[], x: number, y: number): number => c[0]! + c[1]! * x + c[2]! * x * x + c[3]! * y + c[4]! * y * y + c[5]! * x * y;
const quad = (c: number[], x: number): number => c[0]! + c[1]! * x + c[2]! * x * x;

/** a biquadratic fitted to (x, y, v) and scaled to 1 at (x0, y0); null when the points cannot determine it */
export function fitBiquadratic(name: string, pts: Array<[number, number, number]>, x0: number, y0: number, words: string): FittedCurve | null {
  const c = leastSquares(pts.map(([x, y]) => [1, x, x * x, y, y * y, x * y]), pts.map((p) => p[2]));
  if (!c) return null;
  const at = biq(c, x0, y0);
  if (!(at > 0)) return null;
  const s = c.map((k) => k / at);
  const res = pts.map(([x, y, v]) => Math.abs(biq(s, x, y) - v / at) / Math.max(Math.abs(v / at), 1e-9));
  const w = res.indexOf(Math.max(...res));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { cls: "Curve:Biquadratic", name, c: s, xMin: Math.min(...xs), xMax: Math.max(...xs), yMin: Math.min(...ys), yMax: Math.max(...ys), worst: res[w] ?? 0, worstAt: [pts[w]![0], pts[w]![1]], rms: Math.sqrt(res.reduce((t, e) => t + e * e, 0) / res.length), points: pts.length, words };
}
/** a quadratic through (x, v) scaled to 1 at x = 1 (fewer than three distinct x: a line, two: a constant) */
export function fitQuadratic(name: string, pts: Array<[number, number]>, words: string): FittedCurve | null {
  const distinct = new Set(pts.map((p) => p[0].toFixed(6))).size;
  let c: number[] | null;
  if (distinct >= 3) c = leastSquares(pts.map(([x]) => [1, x, x * x]), pts.map((p) => p[1]));
  else if (distinct === 2) { const l = leastSquares(pts.map(([x]) => [1, x]), pts.map((p) => p[1])); c = l ? [l[0]!, l[1]!, 0] : null; }
  else c = [1, 0, 0];
  if (!c) return null;
  const at = quad(c, 1);
  if (!(at > 0)) return null;
  const s = c.map((k) => k / at);
  const res = pts.map(([x, v]) => Math.abs(quad(s, x) - v / at) / Math.max(Math.abs(v / at), 1e-9));
  const w = res.length ? res.indexOf(Math.max(...res)) : -1;
  const xs = pts.map((p) => p[0]);
  return { cls: "Curve:Quadratic", name, c: s, xMin: Math.min(...xs, 1), xMax: Math.max(...xs, 1), worst: w >= 0 ? res[w]! : 0, worstAt: w >= 0 ? [pts[w]![0]] : [], rms: res.length ? Math.sqrt(res.reduce((t, e) => t + e * e, 0) / res.length) : 0, points: pts.length, words };
}

/** linear interpolation of rows (sorted by x) at x; null outside them */
function interp<T>(rows: T[], xOf: (t: T) => number, vOf: (t: T) => number, x: number): number | null {
  const s = [...rows].sort((a, b) => xOf(a) - xOf(b));
  for (let i = 0; i < s.length; i++) {
    const a = s[i]!;
    if (Math.abs(xOf(a) - x) < 1e-9) return vOf(a);
    const b = s[i + 1];
    if (b && xOf(a) < x && x < xOf(b)) return vOf(a) + (vOf(b) - vOf(a)) * (x - xOf(a)) / (xOf(b) - xOf(a));
  }
  return null;
}
const maxOf = (xs: number[]): number => Math.max(...xs);

/** THE FIT of one record — every speed published, and the stated lowest when the record states one */
export function fitWahp(r: WahpRecord): WahpFit {
  const notes: string[] = [], refused: string[] = [], curves: FittedCurve[] = [];
  const key = r.key;
  const P = (cfm: number): number => blowerW(r, cfm);
  const gCool = (row: CoolingRow, cf = 1, pf = 1): { tc: number; sc: number; comp: number } => {
    const p = P(row.cfm);
    return { tc: row.tcMbh * cf * MBH_W + p, sc: row.scMbh * MBH_W + p, comp: row.kw * pf * 1000 - p };
  };
  const gHeat = (row: HeatingRow, cf = 1, pf = 1): { hc: number; comp: number } => {
    const p = P(row.cfm);
    return { hc: row.hcMbh * cf * MBH_W - p, comp: row.kw * pf * 1000 - p };
  };
  const curve = (c: FittedCurve | null, what: string): string => {
    if (!c) { refused.push(`${key}: ${what} — the table's points do not determine it`); return ""; }
    curves.push(c); return c.name;
  };
  const airTable = (s: { airflowTable?: number }): AirflowRow[] => r.airflow?.[s.airflowTable ?? (r.airflow.length - 1)]?.rows ?? [];
  const cooling: CoilSpeed[] = [], heating: CoilSpeed[] = [];
  r.speeds.forEach((s, i) => {
    const n = i + 1, tag = `${key} S${n}`;
    // ── cooling: the reference flows, the rated point interpolated at 85 °F
    const gRef = maxOf(s.cooling.map((x) => x.gpm)), cRef = maxOf(s.cooling.map((x) => x.cfm));
    const refRows = s.cooling.filter((x) => x.gpm === gRef && x.cfm === cRef);
    const at85 = (rows: CoolingRow[], f: (g: { tc: number; sc: number; comp: number }) => number): number | null => interp(rows, (x) => x.ewtF, (x) => f(gCool(x)), VS_RATED.coolWaterF);
    const tcR = at85(refRows, (g) => g.tc), scR = at85(refRows, (g) => g.sc), compR = at85(refRows, (g) => g.comp);
    const netTcR = interp(refRows, (x) => x.ewtF, (x) => x.tcMbh, VS_RATED.coolWaterF);
    if (tcR === null || scR === null || compR === null || netTcR === null) { refused.push(`${key} ${s.label}: no cooling rows at ${VS_RATED.coolWaterF} °F entering water`); return; }
    const capPts: Array<[number, number, number]> = [], eirPts: Array<[number, number, number]> = [];
    const inC = (x: { ewtF: number }): boolean => !r.normalWaterF || (x.ewtF >= r.normalWaterF.cooling[0] && x.ewtF <= r.normalWaterF.cooling[1]);
    for (const row of refRows.filter(inC)) for (const e of r.eatCooling) {
      const g = gCool(row, e.cap, e.power);
      capPts.push([fToC(e.ewbF), fToC(row.ewtF), g.tc / tcR]);
      eirPts.push([fToC(e.ewbF), fToC(row.ewtF), (g.comp / g.tc) / (compR / tcR)]);
    }
    const tons = netTcR / 12;   // the airflow table is per ton of cooling
    const air = airTable(s), rr = (cRef / tons) / 400 * 100;
    const at = (f: (a: AirflowRow) => number): number | null => interp(air, (a) => a.pct, f, rr);
    const tcA = at((a) => a.cool.tc), pwA = at((a) => a.cool.power);
    const capAir: Array<[number, number]> = [], eirAir: Array<[number, number]> = [];
    if (tcA && pwA) for (const a of air) { const x = a.pct / rr; capAir.push([x, a.cool.tc / tcA]); eirAir.push([x, (a.cool.power / pwA) / (a.cool.tc / tcA)]); }
    else notes.push(`${key} ${s.label}: its ${cRef} cfm (${(rr * 4).toFixed(0)} cfm/ton) is outside the airflow table — the airflow curves are flat`);
    const capW: Array<[number, number]> = [], eirW: Array<[number, number]> = [];
    for (const g of [...new Set(s.cooling.map((x) => x.gpm))]) {
      const rows = s.cooling.filter((x) => x.gpm === g && x.cfm === cRef);
      const t = at85(rows, (q) => q.tc), c = at85(rows, (q) => q.comp);
      if (t !== null && c !== null) { capW.push([g / gRef, t / tcR]); eirW.push([g / gRef, (c / t) / (compR / tcR)]); }
    }
    const cs: CoilSpeed = {
      label: s.label, capW: tcR, shr: scR / tcR, cop: tcR / compR, airM3s: cRef * CFM_M3S, waterM3s: gRef * GPM_M3S,
      capFT: curve(fitBiquadratic(`${tag} cool CapFT`, capPts, RATED_C.coolWb, RATED_C.coolWater, `${s.label} cooling capacity (EWB °C, EWT °C), ${refRows.filter(inC).length} rows at ${gRef} gpm / ${cRef} cfm × ${r.eatCooling.length} entering-WB corrections`), `${s.label} cooling capacity curve`),
      eirFT: curve(fitBiquadratic(`${tag} cool EIRFT`, eirPts, RATED_C.coolWb, RATED_C.coolWater, `${s.label} cooling EIR (EWB °C, EWT °C)`), `${s.label} cooling EIR curve`),
      capFAir: curve(fitQuadratic(`${tag} cool CapFAir`, capAir, `${s.label} cooling capacity vs airflow fraction (the airflow correction table at ${(rr * 4).toFixed(0)} cfm/ton)`), `${s.label} cooling airflow curve`),
      eirFAir: curve(fitQuadratic(`${tag} cool EIRFAir`, eirAir, `${s.label} cooling EIR vs airflow fraction`), `${s.label} cooling airflow EIR curve`),
      capFWater: curve(fitQuadratic(`${tag} cool CapFWater`, capW, `${s.label} cooling capacity vs water flow fraction (${capW.length} flows at 85 °F)`), `${s.label} cooling water curve`),
      eirFWater: curve(fitQuadratic(`${tag} cool EIRFWater`, eirW, `${s.label} cooling EIR vs water flow fraction`), `${s.label} cooling water EIR curve`),
    };
    cooling.push(cs);
    // ── heating: the reference flows, the rated point the 70 °F row
    const hg = maxOf(s.heating.map((x) => x.gpm)), hc = maxOf(s.heating.map((x) => x.cfm));
    const hRows = s.heating.filter((x) => x.gpm === hg && x.cfm === hc);
    const at70 = (rows: HeatingRow[], f: (g: { hc: number; comp: number }) => number): number | null => interp(rows, (x) => x.ewtF, (x) => f(gHeat(x)), VS_RATED.heatWaterF);
    const hcR = at70(hRows, (g) => g.hc), hpR = at70(hRows, (g) => g.comp);
    if (hcR === null || hpR === null) { refused.push(`${key} ${s.label}: no heating row at ${VS_RATED.heatWaterF} °F entering water`); return; }
    const hCap: Array<[number, number, number]> = [], hEir: Array<[number, number, number]> = [];
    const inH = (x: { ewtF: number }): boolean => !r.normalWaterF || (x.ewtF >= r.normalWaterF.heating[0] && x.ewtF <= r.normalWaterF.heating[1]);
    for (const row of hRows.filter(inH)) for (const e of r.eatHeating) {
      const g = gHeat(row, e.cap, e.power);
      hCap.push([fToC(e.eatF), fToC(row.ewtF), g.hc / hcR]);
      hEir.push([fToC(e.eatF), fToC(row.ewtF), (g.comp / g.hc) / (hpR / hcR)]);
    }
    const hr = (hc / tons) / 400 * 100;
    const hcA = interp(air, (a) => a.pct, (a) => a.heat.hc, hr), hpA = interp(air, (a) => a.pct, (a) => a.heat.power, hr);
    const hAirC: Array<[number, number]> = [], hAirE: Array<[number, number]> = [];
    if (hcA && hpA) for (const a of air) { const x = a.pct / hr; hAirC.push([x, a.heat.hc / hcA]); hAirE.push([x, (a.heat.power / hpA) / (a.heat.hc / hcA)]); }
    else notes.push(`${key} ${s.label}: its heating ${hc} cfm (${(hr * 4).toFixed(0)} cfm/ton) is outside the airflow table — the airflow curves are flat`);
    const hW: Array<[number, number]> = [], hWE: Array<[number, number]> = [];
    for (const g of [...new Set(s.heating.map((x) => x.gpm))]) {
      const rows = s.heating.filter((x) => x.gpm === g && x.cfm === hc);
      const h = at70(rows, (q) => q.hc), p = at70(rows, (q) => q.comp);
      if (h !== null && p !== null) { hW.push([g / hg, h / hcR]); hWE.push([g / hg, (p / h) / (hpR / hcR)]); }
    }
    heating.push({
      label: s.label, capW: hcR, cop: hcR / hpR, airM3s: hc * CFM_M3S, waterM3s: hg * GPM_M3S,
      capFT: curve(fitBiquadratic(`${tag} heat CapFT`, hCap, RATED_C.heatDb, RATED_C.heatWater, `${s.label} heating capacity (EAT °C, EWT °C), ${hRows.filter(inH).length} rows at ${hg} gpm / ${hc} cfm × ${r.eatHeating.length} entering-air corrections`), `${s.label} heating capacity curve`),
      eirFT: curve(fitBiquadratic(`${tag} heat EIRFT`, hEir, RATED_C.heatDb, RATED_C.heatWater, `${s.label} heating EIR (EAT °C, EWT °C)`), `${s.label} heating EIR curve`),
      capFAir: curve(fitQuadratic(`${tag} heat CapFAir`, hAirC, `${s.label} heating capacity vs airflow fraction (${(hr * 4).toFixed(0)} cfm/ton)`), `${s.label} heating airflow curve`),
      eirFAir: curve(fitQuadratic(`${tag} heat EIRFAir`, hAirE, `${s.label} heating EIR vs airflow fraction`), `${s.label} heating airflow EIR curve`),
      capFWater: curve(fitQuadratic(`${tag} heat CapFWater`, hW, `${s.label} heating capacity vs water flow fraction (${hW.length} flows at 70 °F)`), `${s.label} heating water curve`),
      eirFWater: curve(fitQuadratic(`${tag} heat EIRFWater`, hWE, `${s.label} heating EIR vs water flow fraction`), `${s.label} heating water EIR curve`),
    });
  });
  // the speeds in the order of their capacity (the engine wants them rising)
  cooling.sort((a, b) => a.capW - b.capW); heating.sort((a, b) => a.capW - b.capW);
  // ── a STATED lowest speed below the published ones
  if (r.lowest && cooling.length && heating.length) {
    const f = r.lowest.fraction;
    const add = (list: CoilSpeed[], what: string): void => {
      const top = list[list.length - 1]!, low = list[0]!;
      const cap = top.capW * f;
      if (cap >= low.capW) { notes.push(`${key}: the stated lowest ${(f * 100).toFixed(0)} % of the top ${what} capacity is not below the lowest published speed — not added`); return; }
      // its airflow scaled with capacity from the lowest PUBLISHED speed — the capacity per airflow and the sensible ratio a published
      // speed pairs (taken from the top speed's airflow instead, the coil's leaving air at the engine's rated point fell on saturation:
      // measured, the engine's Severe "outlet air temperature is lower than the dew point", 2026-11-30)
      list.unshift({ ...low, label: `stated ${(f * 100).toFixed(0)} %`, capW: cap, airM3s: low.airM3s * cap / low.capW, waterM3s: low.waterM3s * cap / low.capW,
        stated: `${(f * 100).toFixed(0)} % of the top speed — ${r.lowest!.statedBy}; at the lowest published speed's COP ${low.cop.toFixed(2)} and curves (no efficiency gain claimed below it)` });
    };
    add(cooling, "cooling"); add(heating, "heating");
  }
  const maxCfm = Math.max(...[...cooling, ...heating].map((s) => s.airM3s / CFM_M3S));
  const minCfm = Math.min(...[...cooling, ...heating].map((s) => s.airM3s / CFM_M3S));
  const split = r.blowerSplit;
  const pressurePa = split ? split.espIn * IN_WG_PA * (maxCfm / split.atCfm) ** 2 : 0;
  const fan = {
    maxM3s: maxCfm * CFM_M3S, maxCfm, pressurePa, efficiency: ISO_FAN_EFFICIENCY, minFraction: maxCfm > 0 ? minCfm / maxCfm : 0.25,
    words: split ? `the blower by ISO 13256-1's allowance (the user's ruling): ${split.espIn} in. ESP at ${split.atCfm} cfm, rising with the square of the airflow — ${maxCfm.toFixed(0)} cfm at ${(pressurePa / IN_WG_PA).toFixed(2)} in., ${blowerW(r, maxCfm).toFixed(0)} W at ${ISO_FAN_EFFICIENCY} total efficiency; its power with the cube of the airflow` : "no blower rule",
  };
  const top = (l: CoilSpeed[]): number => l[l.length - 1]?.airM3s ?? 0;
  if (!split && r.powerIncludesBlower) refused.push(`${key}: its tables' power includes the blower and no rule takes the blower out`);
  return { key, cooling, heating, curves, fan, supply: { coolingM3s: top(cooling), heatingM3s: top(heating), noLoadM3s: Math.min(cooling[0]?.airM3s ?? 0, heating[0]?.airM3s ?? 0) }, notes, refused };
}
