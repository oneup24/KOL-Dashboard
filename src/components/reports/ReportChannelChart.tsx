import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ReportEmptyState from "@/components/reports/ReportEmptyState";
import SectionCard from "@/components/shared/SectionCard";
import { useAdSpend } from "@/context/AdSpendContext";
import { leafAdRows } from "@/utils/adSpend";
import { formatHkd } from "@/utils/format";

interface ChannelRow {
  channel: string;
  spend: number;
  revenue: number;
}

const ReportChannelChart = () => {
  const { adRows } = useAdSpend();

  const data = useMemo<ChannelRow[]>(() => {
    const byChannel = new Map<string, ChannelRow>();
    for (const row of leafAdRows(adRows)) {
      const channel = row.channel.trim() || "Uncategorized";
      const entry = byChannel.get(channel) ?? { channel, spend: 0, revenue: 0 };
      entry.spend += row.spendHkd;
      entry.revenue += row.revenueHkd;
      byChannel.set(channel, entry);
    }
    return Array.from(byChannel.values())
      .filter((entry) => entry.spend > 0 || entry.revenue > 0)
      .sort((a, b) => b.spend + b.revenue - (a.spend + a.revenue));
  }, [adRows]);

  return (
    <SectionCard
      title="Channel Performance"
      description="Live ad spend vs. attributed revenue by channel."
    >
      {data.length === 0 ? (
        <ReportEmptyState />
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis
                dataKey="channel"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#64748b", fontSize: 12 }}
                dy={6}
              />
              <YAxis
                width={72}
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#64748b", fontSize: 12 }}
                tickFormatter={(v: number) =>
                  Math.abs(v) >= 1000
                    ? "HK$" + (v / 1000).toFixed(0) + "K"
                    : formatHkd(v)
                }
              />
              <Tooltip
                formatter={(v: number) => formatHkd(v)}
                contentStyle={{
                  borderRadius: "8px",
                  border: "none",
                  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                }}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: "12px", paddingTop: "10px" }} />
              <Bar dataKey="spend" name="Spend" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
              <Bar dataKey="revenue" name="Revenue" fill="#10b981" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </SectionCard>
  );
};

export default ReportChannelChart;
