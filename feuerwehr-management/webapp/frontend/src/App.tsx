import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { Layout } from './components/layout/Layout';
import { LoadingSpinner } from './components/ui/LoadingSpinner';
import { LoginPage } from './pages/auth/LoginPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { ChangePasswordPage } from './pages/auth/ChangePasswordPage';
import { RequireAdmin } from './components/layout/RequireAdmin';
import { RequirePermission } from './components/layout/RequirePermission';
import { BIT_VEHICLES, BIT_OPERATIONS, BIT_EQUIPMENT, BIT_S2 } from './config/permissionBits';

// Pages load on demand (own chunks), so the first load only fetches login, layout and dashboard.
// The Suspense boundary is around the Outlet in Layout, the sidebar stays while a page loads.
const MembersPage = lazy(() => import('./pages/members/MembersPage').then((m) => ({ default: m.MembersPage })));
const MemberDetailPage = lazy(() => import('./pages/members/MemberDetailPage').then((m) => ({ default: m.MemberDetailPage })));
const MemberFormPage = lazy(() => import('./pages/members/MemberFormPage').then((m) => ({ default: m.MemberFormPage })));
const VehiclesPage = lazy(() => import('./pages/vehicles/VehiclesPage').then((m) => ({ default: m.VehiclesPage })));
const VehicleDetailPage = lazy(() => import('./pages/vehicles/VehicleDetailPage').then((m) => ({ default: m.VehicleDetailPage })));
const InventoryPage = lazy(() => import('./pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ArticleDetailPage = lazy(() => import('./pages/inventory/ArticleDetailPage').then((m) => ({ default: m.ArticleDetailPage })));
const InspectionBookPage = lazy(() => import('./pages/inspections/InspectionBookPage').then((m) => ({ default: m.InspectionBookPage })));
const DefectsPage = lazy(() => import('./pages/defects/DefectsPage').then((m) => ({ default: m.DefectsPage })));
const OperationsPage = lazy(() => import('./pages/operations/OperationsPage').then((m) => ({ default: m.OperationsPage })));
const OperationDetailPage = lazy(() => import('./pages/operations/OperationDetailPage').then((m) => ({ default: m.OperationDetailPage })));
const EventsPage = lazy(() => import('./pages/events/EventsPage').then((m) => ({ default: m.EventsPage })));
const EventDetailPage = lazy(() => import('./pages/events/EventDetailPage').then((m) => ({ default: m.EventDetailPage })));
const AttendancePage = lazy(() => import('./pages/events/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const TrainingPage = lazy(() => import('./pages/training/TrainingPage').then((m) => ({ default: m.TrainingPage })));
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => import('./pages/help/HelpPage').then((m) => ({ default: m.HelpPage })));
const UsersPage = lazy(() => import('./pages/users/UsersPage').then((m) => ({ default: m.UsersPage })));
const ScanPage = lazy(() => import('./pages/scan/ScanPage').then((m) => ({ default: m.ScanPage })));
const StatisticsPage = lazy(() => import('./pages/statistics/StatisticsPage').then((m) => ({ default: m.StatisticsPage })));
const ThirdPartyLicensesPage = lazy(() => import('./pages/about/ThirdPartyLicensesPage').then((m) => ({ default: m.ThirdPartyLicensesPage })));
const S2LagenPage = lazy(() => import('./pages/s2/S2LagenPage').then((m) => ({ default: m.S2LagenPage })));
const S2LageDetailPage = lazy(() => import('./pages/s2/S2LageDetailPage').then((m) => ({ default: m.S2LageDetailPage })));

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
      <Routes>
        {/* Public routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/scan/:id" element={<Suspense fallback={<LoadingSpinner />}><ScanPage /></Suspense>} />

        {/* Protected routes */}
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />

          {/* Members - Admin only. Gruppenführer get member names via the Operations personnel picker (GET /members), not this page. */}
          <Route path="/members" element={<RequireAdmin><MembersPage /></RequireAdmin>} />
          <Route path="/members/new" element={<RequireAdmin><MemberFormPage /></RequireAdmin>} />
          <Route path="/members/:id" element={<RequireAdmin><MemberDetailPage /></RequireAdmin>} />

          {/* Vehicles - capability: Fahrzeuge */}
          <Route path="/vehicles" element={<RequirePermission bit={BIT_VEHICLES}><VehiclesPage /></RequirePermission>} />
          <Route path="/vehicles/:id" element={<RequirePermission bit={BIT_VEHICLES}><VehicleDetailPage /></RequirePermission>} />

          {/* Inventory - capability: Gerätewart-Bereich */}
          <Route path="/inventory" element={<RequirePermission bit={BIT_EQUIPMENT}><InventoryPage /></RequirePermission>} />
          <Route path="/inventory/:id" element={<RequirePermission bit={BIT_EQUIPMENT}><ArticleDetailPage /></RequirePermission>} />

          {/* Inspection Book - capability: Gerätewart-Bereich */}
          <Route path="/inspections" element={<RequirePermission bit={BIT_EQUIPMENT}><InspectionBookPage /></RequirePermission>} />

          {/* Defects & Repairs - capability: Gerätewart-Bereich */}
          <Route path="/defects" element={<RequirePermission bit={BIT_EQUIPMENT}><DefectsPage /></RequirePermission>} />

          {/* Operations - capability: Einsätze */}
          <Route path="/operations" element={<RequirePermission bit={BIT_OPERATIONS}><OperationsPage /></RequirePermission>} />
          <Route path="/operations/:id" element={<RequirePermission bit={BIT_OPERATIONS}><OperationDetailPage /></RequirePermission>} />

          {/* Statistics - capability: Einsätze */}
          <Route path="/statistics" element={<RequirePermission bit={BIT_OPERATIONS}><StatisticsPage /></RequirePermission>} />
          <Route path="/s2" element={<RequirePermission bit={BIT_S2}><S2LagenPage /></RequirePermission>} />
          <Route path="/s2/:id" element={<RequirePermission bit={BIT_S2}><S2LageDetailPage /></RequirePermission>} />

          {/* Events */}
          <Route path="/events" element={<EventsPage />} />
          <Route path="/events/:id" element={<EventDetailPage />} />
          <Route path="/events/:id/attendance" element={<AttendancePage />} />

          {/* Training */}
          <Route path="/training" element={<TrainingPage />} />

          {/* Settings */}
          <Route path="/settings" element={<RequireAdmin><SettingsPage /></RequireAdmin>} />

          {/* Help */}
          <Route path="/help" element={<HelpPage />} />

          {/* Password change - accessible for all authenticated users */}
          <Route path="/password" element={<ChangePasswordPage />} />

          {/* Admin */}
          <Route path="/admin/users" element={<RequireAdmin><UsersPage /></RequireAdmin>} />

          {/* Third-party licenses */}
          <Route path="/third-party-licenses" element={<ThirdPartyLicensesPage />} />
        </Route>

        {/* Catch all */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
