import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { getAuthStorage } from '@/lib/api';
import { useCompany } from '@/contexts/CompanyContext';
import {
  Factory,
  Scale,
  Lock,
  UserCircle,
  LogIn,
  Eye,
  EyeOff,
  ShieldCheck,
  Truck,
  CheckCircle2,
  ArrowRight,
  Camera,
  Cpu,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';

export default function Login() {
  const { login, switchRole, isLoading, plants, switchPlant } = useAuth();
  const { company } = useCompany();
  const navigate = useNavigate();

  const [username, setUsername] = useState('superadmin');
  const [password, setPassword] = useState('superadmin123');
  const [selectedPlantId, setSelectedPlantId] = useState<string>('all');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const success = await login({
        username: username.trim(),
        password,
        plantId: selectedPlantId,
      });

      if (success) {
        let targetPath = '/weighbridge';
        try {
          const raw = getAuthStorage()?.getItem('rmc_auth_user');
          if (raw) {
            const parsed = JSON.parse(raw);
            if (String(parsed?.roleId || '').toLowerCase() === 'admin') {
              targetPath = '/dashboard';
            }
          }
        } catch {
          // ignore
        }
        navigate(targetPath);
      } else {
        setErrorMessage('Invalid login details');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Invalid login details');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickRoleAccess = async (roleId: 'super_admin' | 'admin' | 'weighbridge_operator') => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const ok = await switchRole(roleId);
      if (ok) {
        navigate(roleId === 'admin' ? '/dashboard' : '/weighbridge');
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to switch role');
    } finally {
      setSubmitting(false);
    }
  };

  const brandName = company?.companyName || 'Aparna RMC Ltd.';
  const firmSubtitle = company?.firmName || 'Aparna Ready Mix Concrete Pvt. Ltd. • Plant Operations ERP';
  const plantCount = plants.length > 0 ? plants.length : 1;

  return (
    <div className="min-h-screen w-full bg-[#F3F5F7] text-[#1E293B] flex flex-col justify-between relative selection:bg-[#F28C00] selection:text-white">
      {/* Clean White Enterprise Top Bar */}
      <header className="relative z-10 border-b border-[#E2E8F0] bg-white px-6 lg:px-10 py-3.5 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3.5">
          {company?.logoUrl && !logoError ? (
            <div className="h-10 w-10 rounded-lg bg-[#F3F5F7] border border-[#E2E8F0] p-1 flex items-center justify-center overflow-hidden">
              <img
                src={company.logoUrl}
                alt={brandName}
                className="h-full w-full object-contain"
                onError={() => setLogoError(true)}
              />
            </div>
          ) : (
            <div className="h-10 w-10 rounded-lg bg-[#263746] flex items-center justify-center shadow-sm border-b-2 border-[#F28C00]">
              <Factory className="h-5 w-5 text-[#F28C00]" />
            </div>
          )}

          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-base font-bold tracking-tight text-[#263746]">
                {brandName}
              </span>
              <Badge
                variant="outline"
                className="text-[10px] uppercase font-semibold tracking-wider bg-[#F28C00]/10 text-[#F28C00] border-[#F28C00]/30 px-2 py-0.5"
              >
                Enterprise Suite
              </Badge>
            </div>
            <p className="text-[11px] text-[#64748B] font-medium truncate max-w-md">
              {firmSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="hidden md:flex items-center gap-2 bg-[#F3F5F7] border border-[#E2E8F0] px-3.5 py-1.5 rounded-full">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600" />
            </span>
            <span className="text-[#263746] font-medium text-[11px]">
              System Online • {plantCount} {plantCount === 1 ? 'Plant' : 'Plants'} Connected
            </span>
          </div>
          <Badge
            variant="secondary"
            className="bg-[#263746] text-white border-0 text-[11px] font-medium px-2.5 py-1"
          >
            v2.4 Enterprise
          </Badge>
        </div>
      </header>

      {/* Main Split Showcase & Sign-In Console */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-10 max-w-7xl mx-auto w-full">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_20px_50px_-15px_rgba(38,55,70,0.16)]">

          {/* Left Visual Showcase — Real Uploaded Morning RMC Plant Photograph */}
          <div className="lg:col-span-7 relative min-h-[380px] lg:min-h-[600px] p-8 lg:p-12 flex flex-col justify-between overflow-hidden bg-[#263746]">
            {/* Uploaded Daylight Plant Photograph (cropped cleanly via object-cover / bg-cover without stretching) */}
            <div
              role="img"
              aria-label="Aparna Ready-Mix Concrete batching plant with cement silos and transit mixer truck"
              className="absolute inset-0 bg-cover bg-[center_42%]"
              style={{ backgroundImage: `url('/images/rmc-plant-morning.jpg')` }}
            />
            {/* Subtle transparent Industrial Navy overlay preserving blue sky, orange silos & transit mixer */}
            <div className="absolute inset-0 bg-gradient-to-t from-[#263746]/90 via-[#263746]/45 to-[#263746]/30" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#263746]/75 via-[#263746]/25 to-transparent" />

            {/* Top Hero Headline */}
            <div className="relative z-10 max-w-xl">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#263746]/80 border border-[#56A9E8]/40 backdrop-blur-sm text-white text-xs font-semibold mb-5 shadow-sm">
                <Truck className="h-3.5 w-3.5 text-[#F28C00]" />
                <span>Automated Gate-to-Exit Telemetry</span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-[44px] font-extrabold tracking-tight text-white leading-[1.14] drop-shadow-sm">
                Precision RMC <br />
                <span className="text-[#F28C00]">
                  Plant Operations
                </span>
              </h1>
              <p className="mt-3.5 text-white/95 text-sm sm:text-base max-w-md leading-relaxed drop-shadow-sm">
                {company?.tagline || 'Real-time electronic weighbridge capture, AI-powered ANPR gate security, and multi-plant dispatch control built for zero-leakage concrete operations.'}
              </p>
            </div>

            {/* Bottom Operational Telemetry Cards & Compliance Strip */}
            <div className="relative z-10 mt-10 space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl bg-[#263746]/75 backdrop-blur-md border border-white/20 p-3.5 shadow-sm">
                  <div className="flex items-center gap-1.5 text-[#F28C00] text-[11px] font-semibold">
                    <Scale className="h-3.5 w-3.5" />
                    <span>Weighbridge</span>
                  </div>
                  <div className="text-xl font-bold text-white mt-1 tracking-tight tabular-nums">±0.05%</div>
                  <div className="text-[10px] text-white/80 font-medium mt-0.5">Toledo Scale Precision</div>
                </div>

                <div className="rounded-xl bg-[#263746]/75 backdrop-blur-md border border-white/20 p-3.5 shadow-sm">
                  <div className="flex items-center gap-1.5 text-[#56A9E8] text-[11px] font-semibold">
                    <Camera className="h-3.5 w-3.5" />
                    <span>Edge ANPR</span>
                  </div>
                  <div className="text-xl font-bold text-white mt-1 tracking-tight tabular-nums">99.4%</div>
                  <div className="text-[10px] text-white/80 font-medium mt-0.5">Plate Recognition</div>
                </div>

                <div className="rounded-xl bg-[#263746]/75 backdrop-blur-md border border-white/20 p-3.5 shadow-sm">
                  <div className="flex items-center gap-1.5 text-emerald-400 text-[11px] font-semibold">
                    <Cpu className="h-3.5 w-3.5" />
                    <span>Turnaround</span>
                  </div>
                  <div className="text-xl font-bold text-white mt-1 tracking-tight tabular-nums">&lt; 45s</div>
                  <div className="text-[10px] text-white/80 font-medium mt-0.5">Dispatch Velocity</div>
                </div>
              </div>

              <div className="rounded-xl bg-[#263746]/85 backdrop-blur-md border border-white/15 px-4 py-2.5 flex items-center justify-between text-[11px] text-white">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span className="font-medium">Encrypted Hardware &amp; Cloud Sync</span>
                </div>
                <span className="text-white/75 font-medium hidden sm:inline">ISO 9001:2015 Compliant</span>
              </div>
            </div>
          </div>

          {/* Right Authentication Console — Clean White Industrial Panel */}
          <div className="lg:col-span-5 p-7 sm:p-10 lg:p-12 flex flex-col justify-between bg-white border-t lg:border-t-0 lg:border-l border-[#E2E8F0]">
            <div className="max-w-sm w-full mx-auto my-auto space-y-6">
              {/* Header */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F28C00] flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" />
                    Security Terminal
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#263746] bg-[#56A9E8]/15 border border-[#56A9E8]/30 px-2.5 py-0.5 rounded-full">
                    Encrypted Portal
                  </span>
                </div>
                <h2 className="text-2xl font-bold tracking-tight text-[#263746] pt-1">
                  Operator Sign In
                </h2>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Enter your credentials to access live gate feeds, weighment capture, and plant controls.
                </p>
              </div>

              {/* Error Alert */}
              {errorMessage && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2.5">
                  <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" />
                  <span className="font-medium">{errorMessage}</span>
                </div>
              )}

              {/* Sign-In Form */}
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                {/* Plant Terminal Selector */}
                <div className="space-y-1.5">
                  <Label htmlFor="plant-select" className="text-xs font-semibold text-[#263746]">
                    Plant Terminal
                  </Label>
                  <div className="relative">
                    <select
                      id="plant-select"
                      value={selectedPlantId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedPlantId(val);
                        if (val !== 'all') {
                          switchPlant(val);
                        }
                      }}
                      className="w-full h-10 bg-white border border-[#E2E8F0] hover:border-[#56A9E8] text-[#1E293B] rounded-md py-2 pl-10 pr-4 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#F28C00]/30 focus:border-[#F28C00] transition-all cursor-pointer"
                    >
                      <option value="all">
                        All Plants (Enterprise Control)
                      </option>
                      {plants.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.code})
                        </option>
                      ))}
                    </select>
                    <Factory className="h-4 w-4 text-[#F28C00] absolute left-3.5 top-3 pointer-events-none" />
                  </div>
                </div>

                {/* Username */}
                <div className="space-y-1.5">
                  <Label htmlFor="username" className="text-xs font-semibold text-[#263746]">
                    Operator ID / Username
                  </Label>
                  <div className="relative">
                    <Input
                      id="username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Enter username"
                      required
                      className="bg-white border-[#E2E8F0] text-[#1E293B] pl-10 text-xs h-10 focus-visible:ring-[#F28C00]/30 focus-visible:border-[#F28C00]"
                    />
                    <UserCircle className="h-4 w-4 text-[#64748B] absolute left-3.5 top-3" />
                  </div>
                </div>

                {/* Password */}
                <div className="space-y-1.5">
                  <Label htmlFor="password" className="text-xs font-semibold text-[#263746]">
                    Security Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="bg-white border-[#E2E8F0] text-[#1E293B] pl-10 pr-10 text-xs h-10 focus-visible:ring-[#F28C00]/30 focus-visible:border-[#F28C00]"
                    />
                    <Lock className="h-4 w-4 text-[#64748B] absolute left-3.5 top-3" />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-[#64748B] hover:text-[#263746] transition-colors"
                      tabIndex={-1}
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Primary Industrial Orange CTA */}
                <Button
                  type="submit"
                  disabled={submitting || isLoading}
                  className="w-full h-11 rounded-md font-semibold text-sm bg-[#F28C00] hover:bg-[#d97c00] text-white shadow-sm transition-all flex items-center justify-center gap-2 mt-2"
                >
                  {submitting ? (
                    <>
                      <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Authenticating...</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="h-4 w-4" />
                      <span>Sign In to Console</span>
                      <ArrowRight className="h-4 w-4 ml-0.5 opacity-85" />
                    </>
                  )}
                </Button>
              </form>
            </div>

            {/* Subtle, Negligible-Space Quick Demo Role Access */}
            <div className="max-w-sm w-full mx-auto pt-3 mt-4 border-t border-[#E2E8F0] flex items-center justify-between text-[10px] text-[#64748B] opacity-55 hover:opacity-100 transition-opacity">
              <span className="tracking-wide uppercase font-medium">Demo:</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleQuickRoleAccess('super_admin')}
                  className="px-1.5 py-0.5 rounded hover:bg-[#F3F5F7] hover:text-[#263746] transition-colors"
                >
                  Super Admin
                </button>
                <span className="text-[#E2E8F0]">·</span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleQuickRoleAccess('admin')}
                  className="px-1.5 py-0.5 rounded hover:bg-[#F3F5F7] hover:text-[#263746] transition-colors"
                >
                  Admin
                </button>
                <span className="text-[#E2E8F0]">·</span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleQuickRoleAccess('weighbridge_operator')}
                  className="px-1.5 py-0.5 rounded hover:bg-[#F3F5F7] hover:text-[#263746] transition-colors"
                >
                  Weigh Op
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Minimal Enterprise Footer */}
      <footer className="relative z-10 py-3 px-6 text-center text-[11px] text-[#64748B]">
        {company?.firmName || 'Aparna Ready Mix Concrete Pvt. Ltd.'} • Enterprise Weighbridge &amp; ANPR Security Platform
      </footer>
    </div>
  );
}
