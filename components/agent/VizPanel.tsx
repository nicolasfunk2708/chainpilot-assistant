"use client";
import React from "react";
import type { VizSpec } from "@/kenny-engine/types";
import { useVizPanel } from "./VizPanelContext";

const number = (v: any) => (typeof v === "number" ? v : Number(v ?? 0));

function BarChart({
  data,
  xKey: _xKey,
  yKey,
  width = 420,
  height = 220,
}: {
  data: any[];
  xKey: string;
  yKey: string;
  width?: number;
  height?: number;
}) {
  const pad = 24;
  const w = width - pad * 2;
  const h = height - pad * 2;
  const ys = data.map((d) => number(d[yKey]));
  const maxY = Math.max(1, ...ys);
  const bw = w / Math.max(1, data.length);
  return (
    <svg width={width} height={height} className="rounded-xl border border-gray-200 text-indigo-600 bg-white">
      <g transform={`translate(${pad},${pad})`}>
        {data.map((d, i) => {
          const val = number(d[yKey]);
          const barH = (val / maxY) * (h - 20);
          const x = i * bw + 4;
          const y = h - barH;
          return <rect key={i} x={x} y={y} width={bw - 8} height={barH} fill="currentColor" opacity={0.6} rx={6} />;
        })}
        <line x1={0} y1={h} x2={w} y2={h} stroke="currentColor" opacity={0.25} strokeWidth={1} />
      </g>
    </svg>
  );
}

function LineChart({
  data,
  xKey: _xKey,
  yKey,
  width = 420,
  height = 220,
}: {
  data: any[];
  xKey: string;
  yKey: string;
  width?: number;
  height?: number;
}) {
  const pad = 24;
  const w = width - pad * 2;
  const h = height - pad * 2;
  const ys = data.map((d) => number(d[yKey]));
  const maxY = Math.max(1, ...ys);
  const step = data.length > 1 ? w / (data.length - 1) : 0;
  const points = data
    .map((d, i) => {
      const val = number(d[yKey]);
      const x = pad + i * step;
      const y = pad + (h - (val / maxY) * (h - 20));
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg width={width} height={height} className="rounded-xl border border-gray-200 text-indigo-600 bg-white">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PieChart({
  data,
  catKey: _catKey,
  valKey,
  width = 220,
  height = 220,
}: {
  data: any[];
  catKey: string;
  valKey: string;
  width?: number;
  height?: number;
}) {
  const r = Math.min(width, height) / 2 - 8;
  const cx = width / 2;
  const cy = height / 2;
  const vals = data.map((d) => number(d[valKey]));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  let angle = -Math.PI / 2;

  return (
    <svg width={width} height={height} className="rounded-xl border border-gray-200 text-indigo-600 bg-white">
      {data.map((d, i) => {
        const value = number(d[valKey]);
        const nextAngle = angle + (value / total) * Math.PI * 2;
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(nextAngle);
        const y2 = cy + r * Math.sin(nextAngle);
        const large = nextAngle - angle > Math.PI ? 1 : 0;
        const path = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
        angle = nextAngle;
        return <path key={i} d={path} fill="currentColor" opacity={0.45 + (i % 4) * 0.12} stroke="white" strokeWidth={0.5} />;
      })}
    </svg>
  );
}

function DataTable({ columns, rows }: { columns: string[]; rows: any[] }) {
  return (
    <div className="overflow-auto border border-gray-200 rounded-xl bg-white">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>{columns.map((col) => <th key={col} className="text-left px-3 py-2 font-medium">{col}</th>)}</tr>
        </thead>
        <tbody className="text-gray-800">
          {rows.map((row, idx) => (
            <tr key={idx} className={idx % 2 ? 'bg-gray-50/60' : 'bg-white'}>
              {columns.map((col) => (
                <td key={col} className="px-3 py-2 whitespace-nowrap">{String(row?.[col] ?? '')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="list-disc pl-5 text-sm space-y-1 text-gray-800">
      {items.map((item, idx) => (
        <li key={idx}>{item}</li>
      ))}
    </ul>
  );
}

export function VizPanelInner({ spec }: { spec: VizSpec | null }) {
  if (!spec) return <div className="text-sm text-gray-500">Keine Visualisierung ausgewählt.</div>;
  switch (spec.type) {
    case "bar":
      return <BarChart data={spec.data} xKey={spec.x} yKey={spec.y} />;
    case "line":
      return <LineChart data={spec.data} xKey={spec.x} yKey={spec.y} />;
    case "pie":
      return <PieChart data={spec.data} catKey={spec.category} valKey={spec.value} />;
    case "list":
      return <BulletList items={spec.items} />;
    case "table":
      return <DataTable columns={spec.columns} rows={spec.rows} />;
    default:
      return <pre className="text-xs whitespace-pre-wrap bg-white border border-gray-200 rounded-xl p-3">{JSON.stringify(spec, null, 2)}</pre>;
  }
}

export default function VizPanel() {
  const { spec } = useVizPanel();
  return (
    <aside className="w-full md:w-[360px] lg:w-[440px] xl:w-[520px] border-l border-gray-200 bg-slate-50/60">
      <div className="px-4 py-3 border-b border-gray-200">
        <div className="text-xs uppercase tracking-wide text-gray-500">Visualisierung</div>
      </div>
      <div className="p-4">
        <VizPanelInner spec={spec} />
      </div>
    </aside>
  );
}
