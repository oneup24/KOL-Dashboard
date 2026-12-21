import type { ClientStage } from "@/types";

/** The five commercial stages a client moves through, in lifecycle order. */
export const CLIENT_STAGES: ClientStage[] = [
  "lead",
  "quoted",
  "active",
  "dormant",
  "lost",
];

export const CLIENT_STAGE_LABELS: Record<ClientStage, string> = {
  lead: "Lead",
  quoted: "Quoted",
  active: "Active",
  dormant: "Dormant",
  lost: "Lost",
};

/** Legacy rows without a stage are treated as active. */
export const clientStageOf = (stage?: ClientStage): ClientStage =>
  stage ?? "active";

export const clientStageBadgeClass = (stage: ClientStage): string => {
  switch (stage) {
    case "lead":
      return "bg-slate-100 text-slate-600 border-slate-200";
    case "quoted":
      return "bg-blue-100 text-blue-700 border-blue-200";
    case "active":
      return "bg-emerald-100 text-emerald-700 border-emerald-200";
    case "dormant":
      return "bg-orange-100 text-orange-700 border-orange-200";
    case "lost":
      return "bg-rose-100 text-rose-700 border-rose-200";
  }
};
