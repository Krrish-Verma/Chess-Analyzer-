export type UciScoreBound = "lowerbound" | "upperbound";

export type ParsedUciScore =
  | { kind: "cp"; value: number; bound?: UciScoreBound }
  | { kind: "mate"; value: number; bound?: UciScoreBound };

export type UciInfo = {
  type: "info";
  raw: string;
  depth?: number;
  seldepth?: number;
  multipv?: number;
  score?: ParsedUciScore;
  nodes?: number;
  nps?: number;
  timeMs?: number;
  hashfull?: number;
  tbhits?: number;
  currmove?: string;
  currmovenumber?: number;
  wdl?: readonly [number, number, number];
  pv?: string[];
  string?: string;
};

export type UciBestMove = {
  type: "bestmove";
  raw: string;
  move?: string;
  ponder?: string;
};

export type UciId = {
  type: "id";
  raw: string;
  field: "name" | "author" | string;
  value: string;
};

export type UciOption = {
  type: "option";
  raw: string;
  value: string;
};

export type UciControl = {
  type: "uciok" | "readyok";
  raw: string;
};

export type UciUnknown = {
  type: "unknown";
  raw: string;
};

export type UciMessage =
  UciInfo | UciBestMove | UciId | UciOption | UciControl | UciUnknown;

const NUMERIC_INFO_FIELDS = new Map<
  string,
  keyof Pick<
    UciInfo,
    | "depth"
    | "seldepth"
    | "multipv"
    | "nodes"
    | "nps"
    | "timeMs"
    | "hashfull"
    | "tbhits"
    | "currmovenumber"
  >
>([
  ["depth", "depth"],
  ["seldepth", "seldepth"],
  ["multipv", "multipv"],
  ["nodes", "nodes"],
  ["nps", "nps"],
  ["time", "timeMs"],
  ["hashfull", "hashfull"],
  ["tbhits", "tbhits"],
  ["currmovenumber", "currmovenumber"],
]);

function parseInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^-?\d+$/.test(value)) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function parseUciInfo(line: string): UciInfo | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== "info") {
    return null;
  }

  const info: UciInfo = { type: "info", raw: line.trim() };

  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    const numericField = NUMERIC_INFO_FIELDS.get(token);

    if (numericField) {
      const value = parseInteger(tokens[index + 1]);
      if (value !== undefined) {
        // All mapped properties are numeric; the explicit intersection keeps
        // the parser strict without weakening UciInfo with an index signature.
        (info as UciInfo & Record<typeof numericField, number>)[numericField] =
          value;
        index += 1;
      }
      continue;
    }

    if (token === "score") {
      const kind = tokens[index + 1];
      const value = parseInteger(tokens[index + 2]);
      if ((kind === "cp" || kind === "mate") && value !== undefined) {
        const maybeBound = tokens[index + 3];
        const bound =
          maybeBound === "lowerbound" || maybeBound === "upperbound"
            ? maybeBound
            : undefined;
        info.score = { kind, value, ...(bound ? { bound } : {}) };
        index += bound ? 3 : 2;
      }
      continue;
    }

    if (token === "wdl") {
      const wins = parseInteger(tokens[index + 1]);
      const draws = parseInteger(tokens[index + 2]);
      const losses = parseInteger(tokens[index + 3]);
      if (wins !== undefined && draws !== undefined && losses !== undefined) {
        info.wdl = [wins, draws, losses];
        index += 3;
      }
      continue;
    }

    if (token === "currmove" && tokens[index + 1]) {
      info.currmove = tokens[index + 1];
      index += 1;
      continue;
    }

    if (token === "pv") {
      info.pv = tokens.slice(index + 1);
      break;
    }

    if (token === "string") {
      info.string = tokens.slice(index + 1).join(" ");
      break;
    }
  }

  return info;
}

export function parseUciLine(input: string): UciMessage {
  const line = input.trim();

  if (line === "uciok" || line === "readyok") {
    return { type: line, raw: line };
  }

  if (line.startsWith("info ") || line === "info") {
    return parseUciInfo(line) ?? { type: "unknown", raw: line };
  }

  if (line.startsWith("bestmove")) {
    const tokens = line.split(/\s+/);
    const rawMove = tokens[1];
    const move =
      rawMove && rawMove !== "(none)" && rawMove !== "0000"
        ? rawMove
        : undefined;
    const ponderIndex = tokens.indexOf("ponder");
    return {
      type: "bestmove",
      raw: line,
      ...(move ? { move } : {}),
      ...(ponderIndex >= 0 && tokens[ponderIndex + 1]
        ? { ponder: tokens[ponderIndex + 1] }
        : {}),
    };
  }

  if (line.startsWith("id ")) {
    const [, field = "", ...value] = line.split(/\s+/);
    return { type: "id", raw: line, field, value: value.join(" ") };
  }

  if (line.startsWith("option ")) {
    return { type: "option", raw: line, value: line.slice("option ".length) };
  }

  return { type: "unknown", raw: line };
}
