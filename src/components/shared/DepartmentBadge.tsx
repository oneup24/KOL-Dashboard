import type { CampaignDepartment } from "@/types";

const styles: Record<CampaignDepartment, string> = {
  Marketing: "bg-[#0066cc]/10 text-[#0066cc] border-[#0066cc]/20",
  Sales: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

interface DepartmentBadgeProps {
  department: CampaignDepartment;
  className?: string;
}

const DepartmentBadge = ({ department, className = "" }: DepartmentBadgeProps) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border whitespace-nowrap ${styles[department]} ${className}`}
  >
    {department}
  </span>
);

export default DepartmentBadge;
