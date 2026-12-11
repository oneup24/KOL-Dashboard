import { Boxes, Users } from "lucide-react";
import EmptyState from "@/components/shared/EmptyState";
import PageHeader from "@/components/shared/PageHeader";
import SectionCard from "@/components/shared/SectionCard";

interface ComingSoonCampaignsPageProps {
  kind: "supplier" | "hr";
}

const COPY = {
  supplier: {
    title: "Supplier Seasonal",
    description: "Seasonal buying campaigns for packaging, logistics and services.",
    icon: Boxes,
    heading: "Supplier Seasonal campaigns are not built yet",
    body:
      "A seasonal supplier campaign groups a buying window — Christmas packaging, Q1 tooling, a festival run — and tracks what was quoted against what was ordered, so the buying is planned rather than reactive. The pool will be drawn from the Suppliers in the CRM directory, with the agreed terms and delivery dates on each line.",
  },
  hr: {
    title: "HR Hiring",
    description: "Campaigns for hiring and agency recruitment runs.",
    icon: Users,
    heading: "HR Hiring campaigns are not built yet",
    body:
      "An HR hiring campaign runs one brief across agencies and job boards and tracks who applied, who was shortlisted and what each placement costs, in the same shape as a KOL campaign. The pool will be drawn from the Staff directory and the agency contacts, with each candidate advanced through the same stages.",
  },
} as const;

/**
 * A reserved slot for a campaign type that is planned but not built.
 *
 * The route exists so the sidebar can carry the entry and the shape of the
 * navigation is settled, but the screen says plainly that there is nothing
 * here yet — an empty screen that looks broken is worse than an honest
 * placeholder.
 */
const ComingSoonCampaignsPage = ({ kind }: ComingSoonCampaignsPageProps) => {
  const copy = COPY[kind];
  const Icon = copy.icon;

  return (
    <div className="space-y-6">
      <PageHeader title={copy.title} description={copy.description} />

      <SectionCard noPadding>
        <div className="p-6">
          <EmptyState icon={Icon} title={copy.heading} description={copy.body} />
        </div>
      </SectionCard>
    </div>
  );
};

export default ComingSoonCampaignsPage;
