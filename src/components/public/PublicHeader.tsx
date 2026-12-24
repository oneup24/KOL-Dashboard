interface PublicHeaderProps {
  campaignName?: string;
  brandName?: string;
}

/** 1–2 uppercase initials for the public brand mark. */
const brandInitials = (brand: string): string => {
  const parts = brand.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "LO";
  return parts
    .slice(0, 2)
    .map((part) => part.replace(/[^A-Za-z0-9]/g, "").charAt(0))
    .filter(Boolean)
    .join("")
    .toUpperCase() || "LO";
};

/**
 * The public header is deliberately NOT a link: the only in-app route from a
 * campaign page is `/c/:slug`, and "/" belongs to the marketer dashboard
 * (applications inbox, KOL contact details, the CRM). A KOL must never be
 * able to walk into it from the share link.
 */
const PublicHeader = ({ campaignName, brandName }: PublicHeaderProps) => {
  const brand = brandName?.trim() || "LegionOne";
  return (
  <header className="border-b border-slate-100 bg-white/80 backdrop-blur sticky top-0 z-30">
    <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 bg-slate-900 rounded-md flex items-center justify-center text-white font-bold text-sm">
          {brandInitials(brand)}
        </div>
        <div className="leading-none">
          <p className="font-bold text-slate-800 text-sm tracking-tight">{brand}</p>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider">KOL Program</p>
        </div>
      </div>
      <div className="text-xs sm:text-sm text-slate-500 hidden sm:block">
        {campaignName ? <span>Campaign: <span className="text-slate-700 font-medium">{campaignName}</span></span> : null}
      </div>
    </div>
  </header>
  );
};

export default PublicHeader;
