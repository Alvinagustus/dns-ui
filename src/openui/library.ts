import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod";

export interface UiStat {
  kind: "Stat";
  label: string;
  value: string;
  delta?: string;
}

export interface UiList {
  kind: "List";
  items: string[];
}

export interface UiCallout {
  kind: "Callout";
  tone: "info" | "warn" | "ok";
  text: string;
}

export interface UiButton {
  kind: "Button";
  label: string;
  actionId: string;
}

export interface UiTable {
  kind: "Table";
  columns: string[];
  rows: string[][];
}

export interface UiBar {
  kind: "Bar";
  label: string;
  value: number;
  max: number;
  unit?: string;
}

export interface UiKv {
  kind: "KV";
  entries: string[];
}

export interface UiTags {
  kind: "Tags";
  items: string[];
}

export interface UiTimeline {
  kind: "Timeline";
  steps: string[];
}

export interface UiInput {
  kind: "Input";
  field: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
}

export interface UiChecklist {
  kind: "Checklist";
  items: string[];
}

export type UiChild =
  | UiStat
  | UiList
  | UiCallout
  | UiButton
  | UiTable
  | UiBar
  | UiKv
  | UiTags
  | UiTimeline
  | UiInput
  | UiChecklist;

export interface UiCard {
  kind: "Card";
  title: string;
  subtitle?: string;
  children: UiChild[];
}

export const StatComponent = defineComponent({
  name: "Stat",
  description: "Compact key-value metric with optional delta.",
  props: z.object({
    label: z.string(),
    value: z.string(),
    delta: z.string().nullable().optional(),
  }),
  component: null,
});

export const ListComponent = defineComponent({
  name: "List",
  description: "Compact bulleted list of short items.",
  props: z.object({
    items: z.array(z.string()).min(1),
  }),
  component: null,
});

export const CalloutComponent = defineComponent({
  name: "Callout",
  description: "Status banner with tone (info, warn, ok) and short message.",
  props: z.object({
    tone: z.enum(["info", "warn", "ok"]),
    text: z.string(),
  }),
  component: null,
});

export const ButtonComponent = defineComponent({
  name: "Button",
  description: "Interactive DNS action button. actionId must be lowercase alphanumeric/hyphen without act- prefix.",
  props: z.object({
    label: z.string(),
    actionId: z.string().regex(/^[a-z0-9-]+$/),
  }),
  component: null,
});

export const TableComponent = defineComponent({
  name: "Table",
  description: "Compact comparison table with short column headers and row cells.",
  props: z.object({
    columns: z.array(z.string()).min(1),
    rows: z.array(z.array(z.string())).min(1),
  }),
  component: null,
});

export const BarComponent = defineComponent({
  name: "Bar",
  description: "Horizontal progress or allocation bar with numeric value, positive max, and optional unit.",
  props: z.object({
    label: z.string(),
    value: z.number(),
    max: z.number().positive(),
    unit: z.string().nullable().optional(),
  }),
  component: null,
});

export const KvComponent = defineComponent({
  name: "KV",
  description: "Compact key-value spec grid where each entry is 'Key: Value'.",
  props: z.object({
    entries: z.array(z.string()).min(1),
  }),
  component: null,
});

export const TagsComponent = defineComponent({
  name: "Tags",
  description: "Compact row of status or category badges.",
  props: z.object({
    items: z.array(z.string()).min(1),
  }),
  component: null,
});

export const TimelineComponent = defineComponent({
  name: "Timeline",
  description: "Chronological step or itinerary sequence where each step is 'Time - Event'.",
  props: z.object({
    steps: z.array(z.string()).min(1),
  }),
  component: null,
});

export const InputComponent = defineComponent({
  name: "Input",
  description: "Interactive text input whose value is encoded into DNS action subdomain labels (in-<field>-<value>).",
  props: z.object({
    field: z.string().regex(/^[a-z0-9]+$/),
    label: z.string(),
    defaultValue: z.string().nullable().optional(),
    placeholder: z.string().nullable().optional(),
  }),
  component: null,
});

export const ChecklistComponent = defineComponent({
  name: "Checklist",
  description: "Interactive checkbox list for daily tasks, packing, or verification steps.",
  props: z.object({
    items: z.array(z.string()).min(1),
  }),
  component: null,
});

export const CardComponent = defineComponent({
  name: "Card",
  description: "Root screen container with title, optional subtitle, and child components.",
  props: z.object({
    title: z.string(),
    subtitle: z.string().nullable().optional(),
    children: z.array(
      z.union([
        StatComponent.ref,
        ListComponent.ref,
        CalloutComponent.ref,
        ButtonComponent.ref,
        TableComponent.ref,
        BarComponent.ref,
        KvComponent.ref,
        TagsComponent.ref,
        TimelineComponent.ref,
        InputComponent.ref,
        ChecklistComponent.ref,
      ])
    ),
  }),
  component: null,
});

export const dnsUiLibrary = createLibrary({
  root: "Card",
  id: "dns-ui",
  components: [
    CardComponent,
    StatComponent,
    ListComponent,
    CalloutComponent,
    ButtonComponent,
    TableComponent,
    BarComponent,
    KvComponent,
    TagsComponent,
    TimelineComponent,
    InputComponent,
    ChecklistComponent,
  ],
});

export const dnsUiSchema = dnsUiLibrary.toJSONSchema();
