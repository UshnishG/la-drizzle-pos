import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AuthProvider } from '@/contexts/AuthContext';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Staff from './pages/Staff';
import Floor from './pages/Floor';
import KDS from './pages/KDS';
import Bar from './pages/Bar';
import Billing from './pages/Billing';
import Admin from './pages/Admin';
import GuestQR from './pages/GuestQR';
import PairDevice from './pages/PairDevice';
import NotFound from './pages/NotFound';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 1000 * 15, retry: 1 },
  },
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner richColors position="top-right" />
      <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Access & Guest QR Menu */}
          <Route path="/" element={<Login />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/q/:qrToken" element={<GuestQR />} />
          <Route path="/pair/:code" element={<PairDevice />} />

          {/* Strictly Admin (Supabase Auth role = 'owner') */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireAdmin>
                <Admin />
              </ProtectedRoute>
            }
          />

          {/* Staff POS, Floor & Billing (Paired Staff device + code OR Admin) */}
          <Route
            path="/staff"
            element={
              <ProtectedRoute allowedStations={['staff']} allowAdminMonitor>
                <Staff />
              </ProtectedRoute>
            }
          />
          <Route
            path="/floor"
            element={
              <ProtectedRoute allowedStations={['staff']} allowAdminMonitor>
                <Floor />
              </ProtectedRoute>
            }
          />
          <Route
            path="/billing"
            element={
              <ProtectedRoute allowedStations={['staff']} allowAdminMonitor>
                <Billing />
              </ProtectedRoute>
            }
          />

          {/* Separate Preparation Terminals (Paired Kitchen / Bar device OR Admin Monitor) */}
          <Route
            path="/kds"
            element={
              <ProtectedRoute allowedStations={['kitchen']} allowAdminMonitor>
                <KDS />
              </ProtectedRoute>
            }
          />
          <Route
            path="/bar"
            element={
              <ProtectedRoute allowedStations={['bar']} allowAdminMonitor>
                <Bar />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
