import type { ReportType } from "../../api/generated/models";

export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  tool: "Tool",
  configuration: "Configuration",
  model: "Model",
  context: "Context",
  prompt_injection: "Prompt injection",
  other: "Other",
};
