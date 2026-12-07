import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{label}</strong>
      {payload.map((entry) => (
        <span key={entry.dataKey}><i style={{ backgroundColor: entry.color }} />{entry.name}: {entry.value} units</span>
      ))}
    </div>
  );
}

export default function DashboardChart({ data }) {
  const chartData = data.map((item) => ({
    day: new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })
      .format(new Date(`${item.date}T00:00:00Z`)),
    stockIn: item.stockIn,
    stockOut: item.stockOut,
  }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={chartData} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
        <defs>
          <linearGradient id="inboundFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity={0.14} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="outboundFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b9cf6" stopOpacity={0.13} />
            <stop offset="95%" stopColor="#8b9cf6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 5" />
        <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} dy={8} />
        <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
        <Tooltip content={<ChartTooltip />} />
        <Area type="monotone" dataKey="stockIn" name="Stock in" stroke="#10b981" strokeWidth={2} fill="url(#inboundFill)" />
        <Area type="monotone" dataKey="stockOut" name="Stock out" stroke="#8998ed" strokeWidth={2} fill="url(#outboundFill)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}
