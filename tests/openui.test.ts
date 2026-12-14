import { describe, expect, it } from "vitest";
import { parseOpenUiProgram } from "../src/openui/parser.js";
import {
  INDEX_OPENUI_LANG,
  PRESET_TOPICS,
  getPresetInitialScreen,
  resolvePresetAction,
} from "../src/openui/presets.js";

describe("OpenUI Lang schema & presets", () => {
  it("parses the index directory and all preset screens with zero validation errors", () => {
    const indexRes = parseOpenUiProgram(INDEX_OPENUI_LANG);
    expect(indexRes.ok).toBe(true);
    if (indexRes.ok) {
      expect(indexRes.card.title).toBe("DNS-UI Directory");
      expect(indexRes.card.children.length).toBeGreaterThanOrEqual(4);
    }

    const actionMap: Record<string, string[]> = {
      "tokyo-trip": ["hotels", "food", "book", "home"],
      "incident-ops": ["mitigate", "logs", "resolve", "home"],
      "market-desk": ["hedge", "detail", "home"],
    };

    for (const topic of PRESET_TOPICS) {
      const initial = getPresetInitialScreen(topic);
      const parsedInitial = parseOpenUiProgram(initial.openuiLang);
      expect(parsedInitial.ok).toBe(true);
      if (parsedInitial.ok) {
        expect(parsedInitial.card.kind).toBe("Card");
        expect(parsedInitial.card.children.length).toBeGreaterThan(0);
      }

      for (const actionId of actionMap[topic]) {
        const next = resolvePresetAction(topic, actionId);
        expect(next).not.toBeNull();
        if (next) {
          const parsedNext = parseOpenUiProgram(next.openuiLang);
          expect(parsedNext.ok).toBe(true);
          if (parsedNext.ok) {
            expect(parsedNext.card.children.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it("rejects malformed OpenUI Lang programs (Red-to-Green negative test)", () => {
    const unknownRes = parseOpenUiProgram(`root = UnknownWidget("broken")`);
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) {
      expect(unknownRes.errors.length).toBeGreaterThan(0);
    }

    const missingPropsRes = parseOpenUiProgram(`root = Card()`);
    expect(missingPropsRes.ok).toBe(false);
    if (!missingPropsRes.ok) {
      expect(missingPropsRes.errors.length).toBeGreaterThan(0);
    }
  });

  it("parses all 12 OpenUI Lang components in one program", () => {
    const rich = `root = Card("All Twelve", "Coverage", [s, l, c, tbl, bar, kv, tags, tl, inp, chk, btn])
s = Stat("Latency", "12ms", "-4ms")
l = List(["One", "Two"])
c = Callout("ok", "Healthy")
tbl = Table(["ColA", "ColB"], [["R1A", "R1B"], ["R2A", "R2B"]])
bar = Bar("Quota", 75, 100, "%")
kv = KV(["Region: us-east", "Tier: Pro"])
tags = Tags(["DNS", "OpenUI"])
tl = Timeline(["09:00 - Boot", "09:05 - Ready"])
inp = Input("name", "Guest Name", "Alvin", "Your name")
chk = Checklist(["Passport", "Ticket"])
btn = Button("Next", "next")`;
    const parsed = parseOpenUiProgram(rich);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.card.children.map((child) => child.kind)).toEqual([
        "Stat",
        "List",
        "Callout",
        "Table",
        "Bar",
        "KV",
        "Tags",
        "Timeline",
        "Input",
        "Checklist",
        "Button",
      ]);
    }
  });
});
