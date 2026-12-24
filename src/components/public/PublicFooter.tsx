interface PublicFooterProps {
  brandName?: string;
}

const PublicFooter = ({ brandName }: PublicFooterProps) => {
  const brand = brandName?.trim() || "LegionOne";
  return (
    <footer className="border-t border-slate-100 bg-slate-50 mt-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between text-xs text-slate-500">
        <p>© {new Date().getFullYear()} {brand}. All rights reserved.</p>
        <p>Questions? Contact your campaign coordinator.</p>
      </div>
    </footer>
  );
};

export default PublicFooter;
