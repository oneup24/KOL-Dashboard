import { useMemo } from "react";
import { CheckCircle } from "lucide-react";
import { Link } from "react-router-dom";
import InitialsAvatar from "@/components/shared/InitialsAvatar";
import SectionCard from "@/components/shared/SectionCard";
import { useKol } from "@/context/KolContext";
import { formatFollowers } from "@/data/seedKols";
import { displayKolEr } from "@/utils/kolMetrics";

const TopKolsCard = () => {
  const { kols } = useKol();

  const top = useMemo(
    () =>
      [...kols]
        .filter((k) => k.status !== "blacklist")
        .sort((a, b) => b.rating - a.rating)
        .slice(0, 4),
    [kols],
  );

  return (
    <SectionCard
      title="Top Performing KOLs"
      action={
        <Link to="/kols" className="text-sm font-medium text-blue-600 hover:text-blue-700">
          Database
        </Link>
      }
      noPadding
    >
      <div className="divide-y divide-slate-100">
        {top.map((kol) => (
          <div
            key={kol.id}
            className="p-4 sm:p-6 hover:bg-slate-50 transition-colors flex items-center justify-between"
          >
            <div className="flex items-center gap-4 min-w-0">
              <InitialsAvatar name={kol.name} src={kol.avatar} className="w-10 h-10" />
              <div className="min-w-0">
                <h4 className="font-semibold text-slate-800 flex items-center gap-1">
                  {kol.name} <CheckCircle size={14} className="text-blue-500" />
                </h4>
                <p className="text-xs text-slate-500 truncate">
                  @{kol.handle} • {kol.primaryPlatform}
                </p>
              </div>
            </div>
            <div className="flex gap-4 text-right">
              <div className="hidden sm:block">
                <p className="text-xs text-slate-500 mb-0.5">Followers</p>
                <p className="font-semibold text-slate-800">{formatFollowers(kol.followers)}</p>
              </div>
              <div className="hidden sm:block">
                <p className="text-xs text-slate-500 mb-0.5">Eng. Rate</p>
                <p className="font-semibold text-emerald-600">{displayKolEr(kol)}%</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-0.5">Rating</p>
                <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 font-bold flex items-center justify-center text-sm border border-blue-100">
                  {kol.rating}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
};

export default TopKolsCard;
