import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ProviderActivityDatum {
  label: string;
  tokens: number;
  requests: number;
}

interface QuotaChartsProps {
  chartData: ProviderActivityDatum[];
}

export default function QuotaCharts({ chartData }: QuotaChartsProps) {
  return (
    <div className="h-[180px] w-full" aria-label="Measured activity bar chart by provider">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
          <XAxis dataKey="label" stroke="#8F8F98" fontSize={11} tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} stroke="#8F8F98" fontSize={11} tickLine={false} axisLine={false} />
          <Tooltip
            cursor={{ fill: '#1C1C1C' }}
            contentStyle={{
              backgroundColor: '#141414',
              border: '1px solid #262626',
              borderRadius: '10px',
              color: '#F5F5F5',
              fontSize: '12px',
            }}
          />
          <Bar dataKey="requests" name="Calls" fill="#D97757" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
