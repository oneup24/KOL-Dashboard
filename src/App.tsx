import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { KolProvider } from "@/context/KolContext";
import { CampaignsProvider } from "@/context/CampaignsContext";
import { ApplicationsProvider } from "@/context/ApplicationsContext";
import { SheetsProvider } from "@/context/SheetsContext";
import { AuthProvider } from "@/context/AuthContext";
import { CrmEntitiesProvider } from "@/context/CrmEntitiesContext";
import { SettlementsProvider } from "@/context/SettlementsContext";
import { CommerceProvider } from "@/context/CommerceContext";
import { DocumentInboxProvider } from "@/context/DocumentInboxContext";
import { SalesCampaignsProvider } from "@/context/SalesCampaignsContext";
import { AdSpendProvider } from "@/context/AdSpendContext";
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
import CrmSectionPage from "@/pages/CrmSectionPage";
import SalesCampaignsPage from "@/pages/SalesCampaignsPage";
import ComingSoonCampaignsPage from "@/pages/ComingSoonCampaignsPage";
import ReportsPage from "@/pages/ReportsPage";
import ApplicationsPage from "@/pages/ApplicationsPage";
import SettingsPage from "@/pages/SettingsPage";
import SettlementsPage from "@/pages/SettlementsPage";
import CommercePage from "@/pages/CommercePage";
import DocumentInboxPage from "@/pages/DocumentInboxPage";
import PublicCampaignPage from "@/pages/public/PublicCampaignPage";
import PublicConfirmPage from "@/pages/public/PublicConfirmPage";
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
                  {/* Per-participant magic link. Same public shell, so a KOL
                      never sees dashboard chrome and never needs a code. */}
                  <Route path="/confirm/:token" element={<PublicConfirmPage />} />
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
                            <DocumentInboxProvider>
                              <SalesCampaignsProvider>
                                <AdSpendProvider>
                                  <DashboardLayout />
                                </AdSpendProvider>
                              </SalesCampaignsProvider>
                            </DocumentInboxProvider>
                          </CommerceProvider>
                        </SettlementsProvider>
                      </CrmEntitiesProvider>
                    }
                  >
                    <Route path="/" element={<Navigate to="/overview" replace />} />
                    <Route path="/overview" element={<OverviewPage />} />
                    <Route path="/inbox" element={<DocumentInboxPage />} />

                    {/* CRM — one tailored screen per counterparty group. */}
                    <Route path="/crm/clients" element={<CrmSectionPage type="client" />} />
                    <Route path="/crm/suppliers" element={<CrmSectionPage type="supplier" />} />
                    <Route path="/crm/kols" element={<KolsPage />} />
                    <Route path="/crm/staff" element={<CrmSectionPage type="staff" />} />

                    {/* Campaigns — cross-department: creators and selling. */}
                    <Route path="/campaigns/kol" element={<CampaignsPage />} />
                    <Route path="/campaigns/sales" element={<SalesCampaignsPage />} />
                    <Route
                      path="/campaigns/supplier"
                      element={<ComingSoonCampaignsPage kind="supplier" />}
                    />
                    <Route
                      path="/campaigns/hr"
                      element={<ComingSoonCampaignsPage kind="hr" />}
                    />
                    <Route path="/campaigns/:id" element={<CampaignDetailPage />} />

                    <Route path="/settlements" element={<SettlementsPage />} />
                    <Route path="/commerce" element={<CommercePage />} />
                    <Route path="/reports" element={<ReportsPage />} />
                    <Route path="/applications" element={<ApplicationsPage />} />

                    {/* Old links keep working — the CRM and campaign screens
                        moved, but a bookmarked URL must not dead-end. */}
                    <Route path="/kols" element={<Navigate to="/crm/kols" replace />} />
                    <Route path="/campaigns" element={<Navigate to="/campaigns/kol" replace />} />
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
