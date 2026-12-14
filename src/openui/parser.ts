import {
  createParser,
  isElementNode,
  type ElementNode,
  type ValidationError,
} from "@openuidev/lang-core";
import {
  dnsUiSchema,
  type UiButton,
  type UiCallout,
  type UiCard,
  type UiChild,
  type UiList,
  type UiStat,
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
