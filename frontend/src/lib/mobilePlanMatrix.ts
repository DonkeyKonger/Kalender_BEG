import type { AbsenceType, MatrixPerson, MatrixRow, MatrixSite } from "../types/matrix";
import type { Person } from "../types/person";

export type MobileAbsence = {
  personId: number;
  name: string;
  type: AbsenceType | "operational";
  time?: string;
};

export type MobileSite = {
  site: MatrixSite;
  crews: MatrixPerson[][];
};

type WorkDay = { sites: MatrixSite[]; absences: MobileAbsence[] };
export type MobileWorker = { id: number; name: string; days: WorkDay[] };

function normalize(value: string) {
  return value.toLocaleLowerCase("de").normalize("NFD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");
}

// Keep the entire week for each matching person, including other sites and overlaps.
export function mobilePlan(
  dates: string[], rows: MatrixRow[], absences: Map<string, MobileAbsence[]>,
  people: ReadonlyMap<number, Person>, day: string, manager: string, query: string,
) {
  const tokens = normalize(query).trim().split(/\s+/).filter(Boolean);
  function matches(...parts: (string | null | undefined)[]) {
    if (!tokens.length) return true;
    const text = normalize(parts.join(" "));
    return tokens.every(token => text.includes(token));
  }
  function matchesName(id: number, name: string, shortCode?: string) {
    const person = people.get(id);
    return matches(name, shortCode, person?.first_name, person?.last_name, person?.short_code);
  }

  const workers = new Map<number, MobileWorker>();
  function worker(id: number, name: string) {
    let entry = workers.get(id);
    if (!entry) {
      entry = { id, name, days: dates.map(() => ({ sites: [], absences: [] })) };
      workers.set(id, entry);
    }
    return entry;
  }

  const selected = dates.indexOf(day);
  const visibleWorkers = new Set<number>();
  const sites: MobileSite[] = [];
  const daily: MobileSite[] = [];
  for (const { site, cells } of rows) {
    const allowed = manager === "all" || String(site.project_manager_person_id) === manager;
    const siteMatch = matches(site.site_number, site.name, site.location);
    const byDate = new Map(cells.map(cell => [cell.date, cell]));
    let dayMatch = false;
    const crews = dates.map((date, index) => {
      const crew = new Map<number, MatrixPerson>();
      for (const { person } of byDate.get(date)?.assignments ?? []) {
        if (crew.has(person.id)) continue;
        crew.set(person.id, person);
        worker(person.id, person.display_name).days[index].sites.push(site);
        if (allowed && (siteMatch || matchesName(person.id, person.display_name, person.short_code))) {
          visibleWorkers.add(person.id);
          if (index === selected) dayMatch = true;
        }
      }
      return [...crew.values()];
    });
    const entry = { site, crews };
    sites.push(entry);
    if (dayMatch || (allowed && tokens.length && siteMatch)) daily.push(entry);
  }

  dates.forEach((date, index) => {
    for (const item of absences.get(date) ?? []) {
      worker(item.personId, people.get(item.personId)?.display_name ?? item.name).days[index].absences.push(item);
      if (manager === "all" && matchesName(item.personId, item.name)) visibleWorkers.add(item.personId);
    }
  });
  const team = [...workers.values()].filter(person => visibleWorkers.has(person.id))
    .sort((left, right) => left.name.localeCompare(right.name, "de"));
  const absent = (absences.get(day) ?? []).filter(item => matchesName(item.personId, item.name));
  return { sites, daily, workers, team, absent };
}

type Band = {
  start: number;
  span: number;
  site?: MatrixSite;
  absence?: MobileAbsence;
};

// An explicit column for each run lets the grid stack simultaneous entries.
export function weekBands(days: WorkDay[]) {
  const bands: Band[] = [];
  const last = new Map<string, Band>();
  days.forEach(({ sites, absences }, index) => {
    function append(key: string, data: Pick<Band, "site" | "absence">) {
      const previous = last.get(key);
      if (previous && previous.start + previous.span === index) {
        previous.span++;
      } else {
        const band = { start: index, span: 1, ...data };
        bands.push(band);
        last.set(key, band);
      }
    }
    for (const site of sites) append("site-" + site.id, { site });
    for (const absence of absences) append(absence.type, { absence });
    if (!sites.length && !absences.length) append("rest", {});
  });
  return bands;
}
