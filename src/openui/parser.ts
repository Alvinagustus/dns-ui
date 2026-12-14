import {
  createParser,
  isElementNode,
  type ElementNode,
  type ValidationError,
} from "@openuidev/lang-core";
import {
  dnsUiSchema,
  type UiBar,
  type UiButton,
  type UiCallout,
  type UiCard,
  type UiChecklist,
  type UiChild,
  type UiInput,
  type UiKv,
  type UiList,
  type UiStat,
  type UiTable,
  type UiTags,
  type UiTimeline,
} from "./library.js";

export type OpenUiParseResult =
  | {
      ok: true;
      card: UiCard;
      errors: [];
    }
  | {
      ok: false;
      card: null;
      errors: ValidationError[];
    };

const parser = createParser(dnsUiSchema, "Card");

function toChildAst(node: unknown): UiChild | null {
  if (!isElementNode(node)) {
    return null;
  }

  switch (node.typeName) {
    case "Stat": {
      const label = node.props.label;
      const value = node.props.value;
      const delta = node.props.delta;
      if (typeof label !== "string" || typeof value !== "string") return null;
      const stat: UiStat = { kind: "Stat", label, value };
      if (typeof delta === "string" && delta.length > 0) {
        stat.delta = delta;
      }
      return stat;
    }
    case "List": {
      const rawItems = node.props.items;
      if (!Array.isArray(rawItems)) return null;
      const items = rawItems.filter((item): item is string => typeof item === "string");
      if (items.length === 0) return null;
      const list: UiList = { kind: "List", items };
      return list;
    }
    case "Callout": {
      const tone = node.props.tone;
      const text = node.props.text;
      if (
        (tone !== "info" && tone !== "warn" && tone !== "ok") ||
        typeof text !== "string"
      ) {
        return null;
      }
      const callout: UiCallout = { kind: "Callout", tone, text };
      return callout;
    }
    case "Button": {
      const label = node.props.label;
      const actionId = node.props.actionId;
      if (typeof label !== "string" || typeof actionId !== "string") return null;
      const button: UiButton = { kind: "Button", label, actionId };
      return button;
    }
    case "Table": {
      const rawCols = node.props.columns;
      const rawRows = node.props.rows;
      if (!Array.isArray(rawCols) || !Array.isArray(rawRows)) return null;
      const columns = rawCols.filter((c): c is string => typeof c === "string");
      const rows = rawRows
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) => r.filter((cell): cell is string => typeof cell === "string"))
        .filter((r) => r.length > 0);
      if (columns.length === 0 || rows.length === 0) return null;
      const table: UiTable = { kind: "Table", columns, rows };
      return table;
    }
    case "Bar": {
      const label = node.props.label;
      const value = node.props.value;
      const max = node.props.max;
      const unit = node.props.unit;
      if (
        typeof label !== "string" ||
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        typeof max !== "number" ||
        !Number.isFinite(max) ||
        max <= 0
      ) {
        return null;
      }
      const bar: UiBar = { kind: "Bar", label, value, max };
      if (typeof unit === "string" && unit.length > 0) {
        bar.unit = unit;
      }
      return bar;
    }
    case "KV": {
      const rawEntries = node.props.entries;
      if (!Array.isArray(rawEntries)) return null;
      const entries = rawEntries.filter((e): e is string => typeof e === "string");
      if (entries.length === 0) return null;
      const kv: UiKv = { kind: "KV", entries };
      return kv;
    }
    case "Tags": {
      const rawItems = node.props.items;
      if (!Array.isArray(rawItems)) return null;
      const items = rawItems.filter((item): item is string => typeof item === "string");
      if (items.length === 0) return null;
      const tags: UiTags = { kind: "Tags", items };
      return tags;
    }
    case "Timeline": {
      const rawSteps = node.props.steps;
      if (!Array.isArray(rawSteps)) return null;
      const steps = rawSteps.filter((step): step is string => typeof step === "string");
      if (steps.length === 0) return null;
      const timeline: UiTimeline = { kind: "Timeline", steps };
      return timeline;
    }
    case "Input": {
      const field = node.props.field;
      const label = node.props.label;
      const defaultValue = node.props.defaultValue;
      const placeholder = node.props.placeholder;
      if (
        typeof field !== "string" ||
        !/^[a-z0-9]+$/.test(field) ||
        typeof label !== "string"
      ) {
        return null;
      }
      const input: UiInput = { kind: "Input", field, label };
      if (typeof defaultValue === "string" && defaultValue.length > 0) {
        input.defaultValue = defaultValue;
      }
      if (typeof placeholder === "string" && placeholder.length > 0) {
        input.placeholder = placeholder;
      }
      return input;
    }
    case "Checklist": {
      const rawItems = node.props.items;
      if (!Array.isArray(rawItems)) return null;
      const items = rawItems.filter((item): item is string => typeof item === "string");
      if (items.length === 0) return null;
      const checklist: UiChecklist = { kind: "Checklist", items };
      return checklist;
    }
    default:
      return null;
  }
}

function toCardAst(root: ElementNode): UiCard | null {
  if (root.typeName !== "Card") return null;
  const title = root.props.title;
  if (typeof title !== "string" || title.length === 0) return null;

  const subtitle = root.props.subtitle;
  const rawChildren = Array.isArray(root.props.children) ? root.props.children : [];
  const children: UiChild[] = [];
  for (const rawChild of rawChildren) {
    const child = toChildAst(rawChild);
    if (child) {
      children.push(child);
    }
  }

  const card: UiCard = {
    kind: "Card",
    title,
    children,
  };
  if (typeof subtitle === "string" && subtitle.length > 0) {
    card.subtitle = subtitle;
  }
  return card;
}

export function parseOpenUiProgram(source: string): OpenUiParseResult {
  const result = parser.parse(source);
  const errors = result.meta.errors;

  if (errors.length > 0 || !result.root) {
    return {
      ok: false,
      card: null,
      errors:
        errors.length > 0
          ? errors
          : [
              {
                code: "no-root",
                component: "Card",
                path: "",
                message: "Missing root Card() statement.",
              },
            ],
    };
  }

  const card = toCardAst(result.root);
  if (!card) {
    return {
      ok: false,
      card: null,
      errors: [
        {
          code: "type-mismatch",
          component: "Card",
          path: "",
          message: "Root element could not be converted into a valid Card AST.",
        },
      ],
    };
  }

  return {
    ok: true,
    card,
    errors: [],
  };
}
