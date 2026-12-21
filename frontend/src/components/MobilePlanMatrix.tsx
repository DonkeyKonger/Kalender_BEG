import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Eye, Search, Users } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { mobilePlan, weekBands, type MobileAbsence, type MobileSite, type MobileWorker } from "../lib/mobilePlanMatrix";
import { getSiteColorDisplayValue } from "../lib/siteColors";
import type { MatrixPerson, MatrixResponse, MatrixSite } from "../types/matrix";
import { calendarPersonCode, type Person } from "../types/person";
import { getIsoWeekInfo, getIsoWeekStartDate, getLowerSaxonyPublicHolidayMap, toDateInputValue } from "../utils/dateRange";
import { absenceTypeLabels } from "./StatusBadge";
import "./MobilePlanMatrix.css";

type Props = {
  matrix: MatrixResponse | null;
  people: ReadonlyMap<number, Person>;
  absences: Map<string, MobileAbsence[]>;
  day: string;
  onDayChange: (day: string) => void;
  manager: string;
  onManagerChange: (manager: string) => void;
  initialSiteId?: number;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
};

const weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const reasons = { ...absenceTypeLabels, operational: "Betrieblich" };
const shortReasons = { vacation: "Url.", sick: "Krank", free: "ÜStd.", school: "Sch.", other: "Sonst.", operational: "Betr." };
const fullDate = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });
const weekDate = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: "numeric" });

function shiftDay(day: string, offset: number) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + offset);
  return toDateInputValue(date);
}

function siteStyle(site: MatrixSite) {
  return { "--site": getSiteColorDisplayValue(site.color) } as CSSProperties;
}

function SiteLabel({ site }: { site: MatrixSite }) {
  const manager = site.project_manager?.display_name;
  const meta = [site.location, manager && "PL " + manager].filter(Boolean).join(" · ");
  return (
    <span className="mp-site">
      {site.site_number && <span className="mp-number" style={siteStyle(site)}>{site.site_number}</span>}
      <span><strong>{site.name}</strong>{meta && <span className="mp-sub">{meta}</span>}</span>
    </span>
  );
}

function Crew({ people }: { people: MatrixPerson[] }) {
  if (!people.length) return <span className="mp-sub">Kein Einsatz</span>;
  return (
    <span className="mp-chips">
      {people.map(person => (
        <span className="mp-person" key={person.id} aria-label={person.display_name}>
          {calendarPersonCode(person)}
        </span>
      ))}
    </span>
  );
}

function Absence({ item, showName = false }: { item: MobileAbsence; showName?: boolean }) {
  return (
    <span className="mp-absence" data-reason={item.type}>
      <b>{reasons[item.type]}</b>{showName && " " + item.name}{item.time && " · " + item.time}
    </span>
  );
}

function WorkerBands({ worker }: { worker: MobileWorker }) {
  return (
    <span className="mp-grid mp-bands">
      {weekBands(worker.days).map(({ site, absence, start, span }, index) => {
        const period = weekdays[start] + (span > 1 ? " bis " + weekdays[start + span - 1] : "");
        const number = site?.site_number || site?.name;
        const reason = absence && reasons[absence.type];
        const compact = span === 1 || (span === 2 && (reason?.length ?? 0) > 9);
        const label = absence && compact ? shortReasons[absence.type] : reason;
        return (
          <span
            className={site ? "mp-band mp-number" : absence ? "mp-band mp-absence" : "mp-band mp-rest"}
            key={index}
            data-reason={absence?.type}
            style={{ gridColumn: (start + 1) + " / span " + span, ...(site && siteStyle(site)) }}
            aria-label={period + ", " + (site?.name ?? reason ?? "Kein Einsatz")}
          >
            {label ?? number ?? "–"}
          </span>
        );
      })}
    </span>
  );
}

function SiteKey({ team }: { team: MobileWorker[] }) {
  const sites = new Map<number, MatrixSite>();
  for (const worker of team) {
    for (const { sites: assignments } of worker.days) {
      for (const site of assignments) sites.set(site.id, site);
    }
  }
  if (!sites.size) return null;
  const labels = (
    <div className="mp-key">
      {[...sites.values()].map(site => (
        <span key={site.id} style={siteStyle(site)}><b>{site.site_number}</b> {site.name}</span>
      ))}
    </div>
  );
  return sites.size <= 4 ? labels : (
    <details className="mp-legend"><summary>Baustellen ({sites.size})</summary>{labels}</details>
  );
}

function WeekDetail({ site, worker, dates, day }: {
  site?: MobileSite; worker?: MobileWorker; dates: string[]; day: string;
}) {
  if (!site && !worker) return <p className="mp-message">In dieser Woche sind keine Daten vorhanden.</p>;
  return (
    <>
      <div className="mp-detail-title">{site ? <SiteLabel site={site.site} /> : <strong>{worker?.name}</strong>}</div>
      <div className="mp-panel">
        {dates.map((date, index) => {
          const work = worker?.days[index];
          return (
            <div className="mp-detail" key={date} data-selected={day === date}>
              <b>{weekdays[index]} {Number(date.slice(-2))}.</b>
              <div>
                {site && <Crew people={site.crews[index]} />}
                {work?.sites.map(job => <SiteLabel key={job.id} site={job} />)}
                {work?.absences.map((item, i) => <Absence key={i} item={item} />)}
                {work && !work.sites.length && !work.absences.length && <span className="mp-sub">Kein Einsatz</span>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function MobilePlanMatrix({
  matrix, people, absences, day, onDayChange, manager, onManagerChange, initialSiteId, loading, error, onRetry,
}: Props) {
  const [mode, setMode] = useState<"sites" | "workers">("sites");
  const [detail, setDetail] = useState<number | undefined>(initialSiteId);
  const [query, setQuery] = useState("");
  const scroller = useRef<HTMLElement>(null);
  const previousTop = useRef(0);
  const returnTo = useRef<number | null>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const today = toDateInputValue(new Date());
  const monday = getIsoWeekStartDate(day);
  const dates = useMemo(() => weekdays.map((_, index) => shiftDay(monday, index)), [monday]);
  const holidays = useMemo(() => {
    const years = new Set(dates.map(date => Number(date.slice(0, 4))));
    return getLowerSaxonyPublicHolidayMap(years);
  }, [dates]);
  const { week } = getIsoWeekInfo(day);
  const siteMode = mode === "sites";
  const plan = useMemo(() => mobilePlan(dates, matrix?.rows ?? [], absences, people, day, manager, query),
    [dates, matrix, absences, people, day, manager, query]);

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = detail === undefined ? previousTop.current : 0;
    if (detail !== undefined) {
      backButton.current?.focus({ preventScroll: true });
    } else {
      if (returnTo.current !== null) {
        scroller.current?.querySelector<HTMLButtonElement>('[data-row-id="' + returnTo.current + '"]')?.focus({ preventScroll: true });
        returnTo.current = null;
      }
      previousTop.current = 0;
    }
  }, [detail, mode, day, manager, query]);

  function open(id: number) {
    previousTop.current = scroller.current?.scrollTop ?? 0;
    returnTo.current = id;
    setDetail(id);
  }

  return (
    <section className="matrix-page mobile-plan" ref={scroller} aria-label="Baustellenkalender">
      <header className="mp-head">
        <div className="mp-line">
          <h1><CalendarDays size={21} aria-hidden />Baustellenkalender</h1>
          <span className="mp-readonly"><Eye size={14} aria-hidden />Nur Ansicht</span>
        </div>
        {detail === undefined ? (
          <>
            <div className="mp-switch" role="group" aria-label="Ansicht">
              <button type="button" aria-pressed={siteMode} onClick={() => setMode("sites")}>Baustellen</button>
              <button type="button" aria-pressed={!siteMode} onClick={() => setMode("workers")}>Monteure</button>
            </div>
            <div className="mp-tools">
              <label className="mp-search">
                <Search size={17} aria-hidden />
                <input type="search" aria-label="Monteur oder Baustelle suchen" placeholder="Monteur oder Baustelle"
                  value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              <label className="mp-manager">
                <select aria-label="Projektleiter" value={manager} onChange={event => onManagerChange(event.target.value)} disabled={!matrix}>
                  <option value="all">Alle PL</option>
                  {!matrix && manager !== "all" && <option value={manager}>PL …</option>}
                  {matrix?.project_managers.map(person => (
                    <option key={person.id} value={person.id}>PL {person.display_name || person.short_code}</option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden />
              </label>
            </div>
          </>
        ) : (
          <button type="button" className="mp-back" ref={backButton} onClick={() => setDetail(undefined)}>
            <ChevronLeft size={18} aria-hidden />{siteMode ? "Baustellen" : "Alle Monteure"}
          </button>
        )}
      </header>

      <div className="mp-calendar">
        <div className="mp-week">
          <button type="button" aria-label="Vorherige Woche" onClick={() => onDayChange(shiftDay(day, -7))}><ChevronLeft size={20} /></button>
          <strong aria-live="polite">
            KW {week} · {weekDate.formatRange(new Date(monday + "T12:00:00"), new Date(dates[6] + "T12:00:00"))}
          </strong>
          <button type="button" aria-label="Nächste Woche" onClick={() => onDayChange(shiftDay(day, 7))}><ChevronRight size={20} /></button>
          <button type="button" className="mp-today" onClick={() => onDayChange(today)}>Heute</button>
        </div>
        {detail === undefined && siteMode && (
          <div className="mp-grid mp-days">
            {dates.map((date, index) => (
              <button type="button" key={date} aria-pressed={day === date} aria-current={date === today ? "date" : undefined}
                aria-label={fullDate.format(new Date(date + "T12:00:00"))} onClick={() => onDayChange(date)}>
                {weekdays[index]}<b>{Number(date.slice(-2))}</b>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mp-body">
        {error ? (
          <div role="alert" className="mp-message">{error}<button type="button" onClick={onRetry}>Erneut versuchen</button></div>
        ) : loading || !matrix ? (
          <p role="status" className="mp-message">Planung wird geladen …</p>
        ) : detail !== undefined ? (
          <WeekDetail site={siteMode ? plan.sites.find(entry => entry.site.id === detail) : undefined}
            worker={!siteMode ? plan.workers.get(detail) : undefined} dates={dates} day={day} />
        ) : siteMode ? (
          <>
            <h2>{fullDate.format(new Date(day + "T12:00:00"))}{holidays.has(day) && " · " + holidays.get(day)?.name}</h2>
            {plan.daily.length ? (
              <div className="mp-panel">
                {plan.daily.map(({ site, crews }) => {
                  const crew = crews[dates.indexOf(day)];
                  return (
                    <button className="mp-row" type="button" key={site.id} data-row-id={site.id} onClick={() => open(site.id)}>
                      <span className="mp-line">
                        <SiteLabel site={site} />
                        <span className="mp-count"><Users size={15} aria-hidden />{crew.length}<ChevronRight size={17} aria-hidden /></span>
                      </span>
                      <Crew people={crew} />
                    </button>
                  );
                })}
              </div>
            ) : <p className="mp-message" role="status">{query.trim() ? "Kein Treffer für diesen Tag" : "Keine Einsätze geplant"}</p>}
            {plan.absent.length > 0 && (
              <>
                <h2>Fehlzeiten ({plan.absent.length})</h2>
                <div className="mp-chips">{plan.absent.map((item, i) => <Absence key={i} item={item} showName />)}</div>
              </>
            )}
          </>
        ) : plan.team.length ? (
          <>
            <SiteKey team={plan.team} />
            <div className="mp-panel">
              <div className="mp-grid mp-scale">
                {weekdays.map((label, i) => <span key={label} aria-current={dates[i] === today ? "date" : undefined}>{label} {Number(dates[i].slice(-2))}.</span>)}
              </div>
              {plan.team.map(worker => (
                <button className="mp-row" key={worker.id} data-row-id={worker.id} type="button" onClick={() => open(worker.id)}>
                  <span className="mp-line"><strong>{worker.name}</strong><ChevronRight size={17} aria-hidden /></span>
                  <WorkerBands worker={worker} />
                </button>
              ))}
            </div>
          </>
        ) : <p className="mp-message" role="status">{query.trim() ? "Keine Treffer" : "Keine Einträge für diese Woche"}</p>}
      </div>
    </section>
  );
}
