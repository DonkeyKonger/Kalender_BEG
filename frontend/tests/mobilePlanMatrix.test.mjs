import assert from "node:assert/strict";
import test from "node:test";
import { mobilePlan, weekBands } from "../src/lib/mobilePlanMatrix.ts";
import { getIsoWeekInfo, getIsoWeekRange } from "../src/utils/dateRange.ts";

const dates = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];
const one = { id: 1, display_name: "J. Köhle", short_code: "JK" };
const two = { id: 2, display_name: "J. Köhle", short_code: "J2" };
const personMap = new Map([[1, { ...one, first_name: "Jan" }], [2, { ...two, first_name: "Julia" }]]);
const row = (id, name, project_manager_person_id, assignments) => ({
  site: { id, name, site_number: String(8000 + id), project_manager_person_id },
  cells: assignments.map((crew, i) => ({ date: dates[i], assignments: crew.map(person => ({ person })) })).reverse(),
});
const rows = [
  row(1, "Klinik", 10, [[one, one, two], [one], [one], [], [one]]),
  row(2, "Süd", 20, [[], [], [one], [one], [], [two]]),
  row(3, "Reserve", 10, []),
];
const vacation = { personId: 2, name: "J. Köhle", type: "vacation" };
const absent = new Map([
  [dates[0], [{ personId: 3, name: "CE", type: "operational", time: "14:00 – 15:00" }]],
  [dates[4], [vacation]], [dates[5], [vacation]],
]);
const plan = (day = 0, manager = "all", query = "") =>
  mobilePlan(dates, rows, absent, personMap, dates[day], manager, query);

test("only today's staffed sites appear by default, with a unique crew and searchable vacant sites", () => {
  assert.deepEqual(plan().daily.map(item => item.site.id), [1]);
  assert.deepEqual(plan().daily[0].crews[0], [one, two]);
  assert.deepEqual(plan(2).daily.map(item => item.site.id), [1, 2]);
  assert.deepEqual(plan(6).daily, []);
  assert.equal(plan(6, "10", "8003").daily[0].site.id, 3);
  assert.deepEqual(plan(6, "20", "Reserve").daily, []);
});

test("search respects day and project manager, and keeps the complete worker week across sites", () => {
  assert.equal(plan(2, "10", "sud").daily.length, 0);
  assert.equal(plan(2, "20", "sud").daily.length, 1);
  assert.deepEqual(plan(2, "10", "jan kohle").team.map(p => p.id), [1]);
  assert.equal(plan(2, "10", "julia").daily.length, 0);
  assert.equal(plan(2, "10", "JK").team[0].days[3].sites[0].name, "Süd");
  assert.deepEqual(plan(0, "all", "J2").daily[0].crews[0], [one, two]);
});

test("overlaps remain visible, adjacent runs merge by site and breaks interrupt a run", () => {
  const { workers } = plan();
  const bands = weekBands(workers.get(1).days);
  assert.deepEqual(bands.map(b => [b.start, b.span, b.site?.id]), [
    [0, 3, 1], [2, 2, 2], [4, 1, 1], [5, 2, undefined],
  ]);
  assert.equal(workers.get(1).days[2].sites.length, 2);
  assert.deepEqual(workers.get(2).days[2].sites, []);
});

test("absences can coincide with an assignment, including on weekends, and absence-only staff remain findable", () => {
  const { workers, absent: leave } = plan(5);
  assert.deepEqual(leave, [vacation]);
  assert.equal(workers.get(2).days[5].sites[0].id, 2);
  assert.deepEqual(weekBands(workers.get(2).days).filter(b => b.absence), [
    { start: 4, span: 2, absence: vacation },
  ]);
  assert.equal(plan(0, "all", "CE").team[0].days[0].absences[0].time, "14:00 – 15:00");
  assert.equal(plan(0, "10").absent[0].name, "CE");
  assert.equal(plan(4, "all", "jan").absent.length, 0);
});

test("all seven days use the same ISO week, including next January", () => {
  for (const date of dates) {
    const { isoYear, week } = getIsoWeekInfo(date);
    assert.deepEqual(getIsoWeekRange(isoYear, week), { start: dates[0], end: dates[6] });
  }
});
