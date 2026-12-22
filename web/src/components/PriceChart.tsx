import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDateTime, formatPrice, sourceLabel } from "../lib/format";
import type { Currency, PricePoint, Tracker } from "../lib/types";

const COLORS = ["#0a84ff", "#34c759", "#ff9f0a", "#af52de", "#ff375f", "#5e5ce6"];

interface Series {
  key: string;
  name: string;
  color: string;
  dashed: boolean;
}

// Solid line for new prices, dashed for used. One line per shop and condition.
export function buildSeries(trackers: Tracker[], points: PricePoint[]): Series[] {
  const out: Series[] = [];
  trackers.forEach((t, i) => {
    const label = sourceLabel(t.source, t.url);
    const color = COLORS[i % COLORS.length];
    const conds = new Set(points.filter((p) => p.tracker_id === t.id).map((p) => p.condition));
    (["new", "used"] as const).forEach((c) => {
      if (!conds.has(c)) return;
      out.push({ key: `${t.id}_${c}`, name: `${label} · ${c === "new" ? "nuovo" : "usato"}`, color, dashed: c === "used" });
    });
  });
  return out;
}

interface Props {
  trackers: Tracker[];
  points: PricePoint[];
  series: Series[];
  // Currency the lines are drawn in. Each point uses its own day's rate.
  view: Currency;
}

export function PriceChart({ points, series, view }: Props) {
  // Merge points into rows keyed by minute so every line shares one time axis.
  // A point without a stored rate for its day is left out rather than guessed.
  const byMinute = new Map<number, Record<string, number>>();
  for (const p of points) {
    const value = view === "CHF" ? p.price_chf : p.price_eur;
    if (value === null) continue;
    const t = Math.round(new Date(p.ts).getTime() / 60000) * 60000;
    const row = byMinute.get(t) ?? { t };
    row[`${p.tracker_id}_${p.condition}`] = value;
    byMinute.set(t, row);
  }
  const rows = [...byMinute.values()].sort((a, b) => (a.t as number) - (b.t as number));
  const dayFmt = (t: number) => new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Zurich", day: "2-digit", month: "2-digit" }).format(new Date(t));
  const priceFmt = (v: number) => formatPrice(v, view);

  return (
    <div className="chart-wrap" role="img" aria-label="Grafico dei prezzi nel periodo selezionato">
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(v) => dayFmt(Number(v))}
            stroke="var(--muted)"
            tick={{ fontSize: 12 }}
          />
          <YAxis
            domain={["auto", "auto"]}
            tickFormatter={(v) => priceFmt(Number(v))}
            stroke="var(--muted)"
            tick={{ fontSize: 12 }}
            width={96}
          />
          <Tooltip
            labelFormatter={(v) => formatDateTime(new Date(Number(v)).toISOString())}
            formatter={(value, name) => [priceFmt(Number(value)), String(name)]}
            contentStyle={{ borderRadius: 12, border: "1px solid var(--line)" }}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.name}
              type="stepAfter"
              stroke={s.color}
              strokeWidth={2.5}
              strokeDasharray={s.dashed ? "6 4" : undefined}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <ul className="chart-legend" aria-label="Legenda">
        {series.length === 0 ? <li className="muted">Nessun prezzo registrato in questo periodo.</li> : null}
        {series.map((s) => (
          <li key={s.key}>
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" stroke={s.color} strokeWidth="3" strokeDasharray={s.dashed ? "6 4" : undefined} />
            </svg>
            <span>{s.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export type { Series };
