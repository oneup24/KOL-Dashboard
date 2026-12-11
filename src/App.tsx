import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { KolProvider } from "@/context/KolContext";
import { CampaignsProvider } from "@/context/CampaignsContext";
import { ApplicationsProvider } from "@/context/ApplicationsContext";
import { SheetsProvider } from "@/context/SheetsContext";
import { AuthProvider } from "@/context/AuthContext";
import { CrmEntitiesProvider } from "@/context/CrmEntitiesContext";
import { SettlementsProvider } from "@/context/SettlementsContext";
import { CommerceProvider } from "@/context/CommerceContext";
import { MessageTemplatesProvider } from "@/components/shared/MessageTemplatesProvider";
import DashboardLayout from "@/components/layout/DashboardLayout";
import DashboardGate from "@/components/layout/DashboardGate";
import PublicLayout from "@/components/layout/PublicLayout";
import PublicPathRedirect, { normalizePublicPath } from "@/components/PublicPathRedirect";
import SeedOnConnect from "@/components/SeedOnConnect";
import OverviewPage from "@/pages/OverviewPage";
import CampaignsPage from "@/pages/CampaignsPage";
import CampaignDetailPage from "@/pages/CampaignDetailPage";
import KolsPage from "@/pages/KolsPage";
import ReportsPage from "@/pages/ReportsPage";
import ApplicationsPage from "@/pages/ApplicationsPage";
import SettingsPage from "@/pages/SettingsPage";
import SettlementsPage from "@/pages/SettlementsPage";
import CommercePage from "@/pages/CommercePage";
import PublicCampaignPage from "@/pages/public/PublicCampaignPage";
import NotFoundPage from "@/pages/NotFoundPage";

/**
 * The public share link is a real path on the host (`/c/<slug>/`) while the
 * app routes on the hash. Normalise the fragment before the router is built
 * so the first paint is already the public page — a KOL following the link
 * never sees the dashboard chrome flash past.
 */
normalizePublicPath();

/**
 * Provider nesting matters:
 *   SheetsProvider     — Google Sheets sync (config + snapshot)
 *     KolProvider        — master CRM record (no dependencies)
 *       CampaignsProvider — campaign list (no dependencies)
 *         ApplicationsProvider — reads useKol() + useCampaigns()
 *           SeedOnConnect — writes the demo records into a freshly connected,
 *                           still-empty sheet (reads all three contexts)
 *           MessageTemplatesProvider — editable template copy
 *             HashRouter
 *
 * The auth context, the CRM depot and the settlements ledger sit BELOW
 * the router, around
 * the dashboard branch only — so a KOL opening a share link never pulls
 * sign-in state into that tree. The public campaign page (`/c/:slug`) is a
 * sibling route and is never wrapped by them — a KOL opening a share
 * link must not pull dashboard-only state into that tree.
 */
const App = () => (
  <SheetsProvider>
    <KolProvider>
      <CampaignsProvider>
        <ApplicationsProvider>
          <SeedOnConnect />
          <MessageTemplatesProvider>
            <HashRouter>
              <PublicPathRedirect />
              <Routes>
                {/* Public KOL-facing campaign page — no dashboard chrome and
                    never behind the access code: a KOL has no code. */}
                <Route element={<PublicLayout />}>
                  <Route path="/c/:slug" element={<PublicCampaignPage />} />
                </Route>

                {/* Marketer dashboard — behind the access code when one is
                    configured. The gate sits OUTSIDE the layout so the lock
                    screen has no dashboard chrome around it. */}
                <Route element={
                  <AuthProvider>
                    <DashboardGate />
                  </AuthProvider>
                }>
                  <Route
                    element={
                      <CrmEntitiesProvider>
                        <SettlementsProvider>
                          <CommerceProvider>
                            <DashboardLayout />
                          </CommerceProvider>
                        </SettlementsProvider>
                      </CrmEntitiesProvider>
                    }
                  >
                    <Route path="/" element={<Navigate to="/overview" replace />} />
                    <Route path="/overview" element={<OverviewPage />} />
                    <Route path="/campaigns" element={<CampaignsPage />} />
                    <Route path="/campaigns/:id" element={<CampaignDetailPage />} />
                    <Route path="/kols" element={<KolsPage />} />
                    <Route path="/settlements" element={<SettlementsPage />} />
                    <Route path="/commerce" element={<CommercePage />} />
                    <Route path="/reports" element={<ReportsPage />} />
                    <Route path="/applications" element={<ApplicationsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                  </Route>
                </Route>

                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </HashRouter>
          </MessageTemplatesProvider>
        </ApplicationsProvider>
      </CampaignsProvider>
    </KolProvider>
  </SheetsProvider>
);

export default App;
