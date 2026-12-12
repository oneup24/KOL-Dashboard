import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Printer, Save, ShieldCheck, X } from "lucide-react";
import PayslipPrintModal from "@/components/crm/PayslipPrintModal";
import { useCrmEntities } from "@/context/CrmEntitiesContext";
import { formatHkd } from "@/utils/format";
import {
  grossPayoutFromBreakdown,
  netPayoutFromBreakdown,
  totalCompanyCostFromBreakdown,
  tenureFromHireDate,
} from "@/utils/staffPayouts";
import type { CrmEntity, StaffPayoutBreakdown, StaffProfileDetails } from "@/types";

interface StaffProfileDrawerProps {
  entity: CrmEntity;
  onClose: () => void;
}

const inputClass =
  "w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-slate-400 focus:ring-2 focus:ring-slate-100 outline-none";

/**
 * The people file behind one staff member.
 *
 * A Hong Kong SME without an HR department keeps this by hand, so the drawer
 * is an editable record rather than a calculator: the founder or the CPA
 * types the figures they already hold, and the app adds them up and shows
 * the two numbers that matter — what the employee receives and what the
 * business costs.
 *
 * Nothing here computes statutory payroll. MPF amounts are manual records,
 * and tenure is a calendar reading for display only.
 */
const StaffProfileDrawer = ({ entity, onClose }: StaffProfileDrawerProps) => {
  const { updateEntity } = useCrmEntities();
  const [breakdown, setBreakdown] = useState<StaffPayoutBreakdown>(
    entity.staffPayoutBreakdown ?? { baseSalaryHkd: 0 },
  );
  const [profile, setProfile] = useState<StaffProfileDetails>(entity.staffProfile ?? {});
  const [aiOpen, setAiOpen] = useState(false);
  const [payslipOpen, setPayslipOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Escape closes the drawer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !payslipOpen) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, payslipOpen]);

  const gross = useMemo(() => grossPayoutFromBreakdown(breakdown), [breakdown]);
  const net = useMemo(() => netPayoutFromBreakdown(breakdown), [breakdown]);
  const companyCost = useMemo(
    () => totalCompanyCostFromBreakdown(breakdown),
    [breakdown],
  );
  const tenure = useMemo(() => tenureFromHireDate(profile.hireDate), [profile.hireDate]);

  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }, []);

  const setAmount = (key: keyof StaffPayoutBreakdown, raw: string) => {
    const parsed = Number(raw);
    const value = raw.trim() === "" || !Number.isFinite(parsed) ? 0 : parsed;
    setBreakdown((prev) => ({ ...prev, [key]: value }));
  };

  const setProfileField = (key: keyof StaffProfileDetails, value: string) => {
    setProfile((prev) => ({ ...prev, [key]: value }));
  };

  const save = () => {
    updateEntity(entity.id, {
      staffPayoutBreakdown: breakdown,
      staffProfile: profile,
    });
    setNotice("Saved to the staff record.");
  };

  const amountField = (
    label: string,
    key: keyof StaffPayoutBreakdown,
    value: number,
  ) => (
    <div>
      <label htmlFor={`breakdown-${key}`} className="block text-xs font-medium text-slate-600 mb-1">
        {label}
      </label>
      <input
        id={`breakdown-${key}`}
        type="number"
        min={0}
        step={100}
        value={value}
        onChange={(event) => setAmount(key, event.target.value)}
        className={`${inputClass} tabular-nums`}
      />
    </div>
  );

  const textField = (
    label: string,
    key: keyof StaffProfileDetails,
    value: string | undefined,
    placeholder?: string,
  ) => (
    <div>
      <label htmlFor={`profile-${key}`} className="block text-xs font-medium text-slate-600 mb-1">
        {label}
      </label>
      <input
        id={`profile-${key}`}
        type="text"
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(event) => setProfileField(key, event.target.value)}
        className={inputClass}
      />
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close profile"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />

      <aside className="relative w-full sm:max-w-xl h-full bg-white shadow-2xl flex flex-col">
        <div className="flex items-start justify-between px-5 py-4 border-b border-slate-200/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-slate-500">Staff profile</span>
              {profile.hireDate ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  {tenure}
                </span>
              ) : null}
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1 truncate">{entity.name}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {profile.roleTitle ?? "No role title"} · {entity.id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-slate-600 shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Compensation &amp; Itemised Breakdown
            </p>
            <div className="grid grid-cols-2 gap-3 mt-3">
              {amountField("Base Salary", "baseSalaryHkd", breakdown.baseSalaryHkd)}
              {amountField("Commission", "commissionHkd", breakdown.commissionHkd ?? 0)}
              {amountField(
                "Travel Allowance",
                "travelAllowanceHkd",
                breakdown.travelAllowanceHkd ?? 0,
              )}
              {amountField("Petty Cash", "pettyCashHkd", breakdown.pettyCashHkd ?? 0)}
              {amountField(
                "Employer MPF Record",
                "mpfEmployerHkd",
                breakdown.mpfEmployerHkd ?? 0,
              )}
              {amountField(
                "Employee MPF Record",
                "mpfEmployeeHkd",
                breakdown.mpfEmployeeHkd ?? 0,
              )}
            </div>

            <div className="grid grid-cols-3 gap-3 mt-4">
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Gross
                </p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(gross)}
                </p>
              </div>
              <div className="rounded-lg bg-[#0066cc]/5 border border-[#0066cc]/20 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wider text-[#0066cc] font-semibold">
                  Net payout
                </p>
                <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(net)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Company cost
                </p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                  {formatHkd(companyCost)}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 mt-2.5 flex items-start gap-1.5">
              <ShieldCheck size={12} className="text-slate-400 mt-0.5 flex-shrink-0" />
              Operational records entered manually; statutory MPF/418 verified by CPA/Xero.
            </p>
          </section>

          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Benefits &amp; People Profile
            </p>
            <div className="grid grid-cols-2 gap-3 mt-3">
              {textField("Role Title", "roleTitle", profile.roleTitle, "Campaign Manager")}
              <div>
                <label
                  htmlFor="profile-hireDate"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  Hire Date
                </label>
                <input
                  id="profile-hireDate"
                  type="date"
                  value={profile.hireDate ?? ""}
                  onChange={(event) => setProfileField("hireDate", event.target.value)}
                  className={inputClass}
                />
              </div>
              {textField(
                "Insurance Plan",
                "insurancePlan",
                profile.insurancePlan,
                "Group Life + Work Injury",
              )}
              {textField("Medical Plan", "medicalPlan", profile.medicalPlan, "Outpatient Tier A")}
            </div>

            <div className="mt-3">
              <label
                htmlFor="profile-jobDescription"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Job Description
              </label>
              <textarea
                id="profile-jobDescription"
                rows={3}
                value={profile.jobDescription ?? ""}
                placeholder="What this person is responsible for."
                onChange={(event) => setProfileField("jobDescription", event.target.value)}
                className={inputClass}
              />
            </div>

            <div className="mt-3">
              <label
                htmlFor="profile-appraisalSummary"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Appraisal Summary
              </label>
              <textarea
                id="profile-appraisalSummary"
                rows={3}
                value={profile.appraisalSummary ?? ""}
                placeholder="The last review, and what comes next."
                onChange={(event) => setProfileField("appraisalSummary", event.target.value)}
                className={inputClass}
              />
            </div>
          </section>

          <section>
            <button
              type="button"
              onClick={() => setAiOpen((open) => !open)}
              aria-expanded={aiOpen}
              className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 px-3 py-2.5 text-left hover:bg-slate-50"
            >
              <span className="text-xs font-semibold text-slate-700">
                AI Role &amp; Workload Note (Reference Only)
              </span>
              <ChevronDown
                size={15}
                className={`text-slate-400 flex-shrink-0 transition-transform ${
                  aiOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {aiOpen ? (
              <div className="mt-2 rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                <p className="text-sm text-slate-700">
                  {profile.aiRoleNote ?? "No note recorded for this staff member."}
                </p>
                <textarea
                  rows={2}
                  value={profile.aiRoleNote ?? ""}
                  placeholder="Add a workload note for your own reference."
                  onChange={(event) => setProfileField("aiRoleNote", event.target.value)}
                  className={`${inputClass} mt-2`}
                />
              </div>
            ) : null}
          </section>

          {notice ? (
            <p className="text-sm text-[#0066cc] bg-[#0066cc]/5 border border-[#0066cc]/20 rounded-lg px-3 py-2">
              {notice}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-4 border-t border-slate-200/80 bg-slate-50">
          <button
            type="button"
            onClick={() => setPayslipOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-200 bg-white text-slate-700 text-sm font-medium rounded-lg hover:border-slate-400"
          >
            <Printer size={15} />
            Print Payslip PDF
          </button>
          <button
            type="button"
            onClick={save}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0066cc] text-white text-sm font-medium rounded-lg hover:bg-[#0052a3]"
          >
            <Save size={15} />
            Save changes
          </button>
        </div>
      </aside>

      {payslipOpen ? (
        <PayslipPrintModal
          entity={{ ...entity, staffPayoutBreakdown: breakdown, staffProfile: profile }}
          month={currentMonth}
          onClose={() => setPayslipOpen(false)}
        />
      ) : null}
    </div>
  );
};

export default StaffProfileDrawer;
