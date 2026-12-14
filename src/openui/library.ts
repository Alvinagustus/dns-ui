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

export type UiChild = UiStat | UiList | UiCallout | UiButton;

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
  ],
});

export const dnsUiSchema = dnsUiLibrary.toJSONSchema();
