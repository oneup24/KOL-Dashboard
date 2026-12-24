import { BarChart3 } from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";

export const REPORT_EMPTY_MESSAGE =
  "No report data yet — add campaigns, ad spend rows or settlements to populate reports.";

const ReportEmptyState = () => (
  <EmptyState
    icon={BarChart3}
    title="Nothing to report yet"
    description={REPORT_EMPTY_MESSAGE}
  />
);

export default ReportEmptyState;
