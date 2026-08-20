"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  classificationMeta,
  type DisplayClassification,
} from "./classification-badge";

export type GraphPoint = {
  ply: number;
  move: string;
  evaluation?: number;
  classification?: DisplayClassification;
  expectedPointsLoss?: number;
};

const markedClassifications = new Set<DisplayClassification>([
  "brilliant",
  "great",
  "best",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
]);

function ClassificationDot({
  cx,
  cy,
  payload,
}: {
  cx?: number;
  cy?: number;
  payload?: GraphPoint;
}) {
  const classification = payload?.classification;
  if (
    cx === undefined ||
    cy === undefined ||
    !classification ||
    !markedClassifications.has(classification)
  ) {
    return <g />;
  }

  return (
    <g
      className={`graph-classification-marker graph-marker-${classification}`}
      transform={`translate(${cx} ${cy})`}
    >
      <circle r={8} />
      <text aria-hidden="true" dy="0.34em" textAnchor="middle">
        {classificationMeta[classification].symbol}
      </text>
    </g>
  );
}

function GraphTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: GraphPoint }[];
}) {
  if (!active || !payload?.[0]) return null;
  const point = payload[0].payload;
  const moveNumber = `${Math.ceil(point.ply / 2)}${point.ply % 2 ? "." : "…"}`;
  return (
    <div className="graph-tooltip">
      <strong>
        {moveNumber} {point.move}
      </strong>
      <span>
        Evaluation{" "}
        {point.evaluation === undefined
          ? "pending"
          : `${point.evaluation > 0 ? "+" : ""}${point.evaluation.toFixed(2)}`}
      </span>
      {point.classification && (
        <span>{classificationMeta[point.classification].label}</span>
      )}
      {point.expectedPointsLoss !== undefined && (
        <span>
          Expected-points loss {(point.expectedPointsLoss * 100).toFixed(1)}%
        </span>
      )}
    </div>
  );
}

export function EvaluationGraph({
  points,
  variation = [],
  currentPly,
  onNavigate,
}: {
  points: GraphPoint[];
  variation?: GraphPoint[];
  currentPly: number;
  onNavigate?: (ply: number) => void;
}) {
  const maxPly = Math.max(
    1,
    ...points.map((point) => point.ply),
    ...variation.map((point) => point.ply),
  );
  const data = Array.from({ length: maxPly + 1 }, (_, ply) => {
    const original = points.find((point) => point.ply === ply);
    const branch = variation.find((point) => point.ply === ply);
    return {
      ...(original ?? { ply, move: ply === 0 ? "Start" : "Pending" }),
      evaluation:
        original?.evaluation === undefined
          ? undefined
          : Math.max(-10, Math.min(10, original.evaluation)),
      variation:
        branch?.evaluation === undefined
          ? undefined
          : Math.max(-10, Math.min(10, branch.evaluation)),
    };
  });

  return (
    <div className="evaluation-graph" aria-label="Evaluation by move">
      <div className="graph-legend">
        <span>
          <i className="legend-original" /> Game
        </span>
        {variation.length > 0 && (
          <span>
            <i className="legend-variation" /> Variation
          </span>
        )}
      </div>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data}
          margin={{ top: 12, right: 9, left: -25, bottom: 0 }}
          onClick={(event) => {
            const payload = event as unknown as {
              activePayload?: Array<{ payload?: { ply?: unknown } }>;
            };
            const ply = payload.activePayload?.[0]?.payload?.ply;
            if (typeof ply === "number") onNavigate?.(ply);
          }}
        >
          <CartesianGrid stroke="rgba(45,42,38,.11)" vertical={false} />
          <XAxis dataKey="ply" hide />
          <YAxis
            domain={[-10, 10]}
            ticks={[-5, 0, 5]}
            tick={{ fill: "#625f59", fontSize: 11, fontWeight: 650 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            content={<GraphTooltip />}
            cursor={{ stroke: "rgba(45,42,38,.28)" }}
          />
          <ReferenceLine y={0} stroke="rgba(45,42,38,.32)" strokeWidth={1.5} />
          <ReferenceLine x={currentPly} stroke="#d6a21f" strokeWidth={2} />
          <Line
            type="monotone"
            dataKey="evaluation"
            connectNulls={false}
            stroke="#2f959b"
            strokeWidth={3.25}
            dot={<ClassificationDot />}
            activeDot={{ r: 4, fill: "#f3efe5" }}
            isAnimationActive={false}
          />
          {variation.length > 0 && (
            <Line
              type="monotone"
              dataKey="variation"
              connectNulls={false}
              stroke="#8266b0"
              strokeDasharray="6 5"
              strokeWidth={3}
              dot={false}
              isAnimationActive={false}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
