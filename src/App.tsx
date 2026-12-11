import React from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { CompanyProvider } from "@/contexts/CompanyContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { Layout } from "@/components/Layout";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";

import Dashboard from "./pages/Dashboard";
import Weighbridge from "./pages/Weighbridge";
import DeviceConfig from "./pages/DeviceConfig";
import UserManagement from "./pages/UserManagement";
import RoleManagement from "./pages/RoleManagement";
import PlantManagement from "./pages/PlantManagement";
import CompanySettings from "./pages/CompanySettings";
import Login from "./pages/Login";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

function HomeRedirect() {
  const { user, role } = useAuth();
  const isAdminRole = String(user?.roleId || role?.id || "").toLowerCase() === "admin";
  return <Navigate to={isAdminRole ? "/dashboard" : "/weighbridge"} replace />;
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <CompanyProvider>
        <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <ErrorBoundary fallbackTitle="Application Error">
            <Layout>
              <ErrorBoundary fallbackTitle="View Error">
                <Routes>
              {/* Standalone Login Page */}
              <Route path="/login" element={<Login />} />

              {/* Active Operations Routes */}
              <Route 
                path="/" 
                element={<HomeRedirect />} 
              />
              <Route 
                path="/dashboard" 
                element={<ProtectedRoute requiredPath="/dashboard" requiredRole="admin"><Dashboard /></ProtectedRoute>} 
              />
              <Route 
                path="/weighbridge" 
                element={<ProtectedRoute requiredPath="/weighbridge"><Weighbridge /></ProtectedRoute>} 
              />

              {/* Administration & Configuration Routes */}
              <Route 
                path="/plants" 
                element={<ProtectedRoute requiredPath="/plants"><PlantManagement /></ProtectedRoute>} 
              />
              <Route 
                path="/plant-management" 
                element={<Navigate to="/plants" replace />} 
              />
              <Route 
                path="/users" 
                element={<ProtectedRoute requiredPath="/users"><UserManagement /></ProtectedRoute>} 
              />
              <Route 
                path="/roles" 
                element={<ProtectedRoute requiredPath="/roles"><RoleManagement /></ProtectedRoute>} 
              />
              <Route 
                path="/device-config" 
                element={<ProtectedRoute requiredPath="/device-config"><DeviceConfig /></ProtectedRoute>} 
              />
              <Route 
                path="/settings" 
                element={<ProtectedRoute requiredPath="/settings"><CompanySettings /></ProtectedRoute>} 
              />
              <Route 
                path="/company-settings" 
                element={<ProtectedRoute requiredPath="/settings"><CompanySettings /></ProtectedRoute>} 
              />

              {/* Fallback Catch-All */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </ErrorBoundary>
        </Layout>
      </ErrorBoundary>
    </BrowserRouter>
      </TooltipProvider>
      </CompanyProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
