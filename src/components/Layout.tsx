import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useCompany } from "@/contexts/CompanyContext";
import { useNavigate, useLocation } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowRightLeft,
  LogOut,
  Factory,
  Bell,
  Settings,
} from "lucide-react";
import { toast } from "sonner";

interface LayoutProps {
  children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const { user, role, isSuperAdmin, hasAllPlantsAccess, logout, activePlant, plants, switchPlant, refreshPlants, hasAccess } = useAuth();
  const { company } = useCompany();
  const navigate = useNavigate();
  const location = useLocation();

  // On login route, render standalone without sidebar & header
  if (location.pathname === '/login') {
    return <>{children}</>;
  }

  const roleColor = user?.roleColor || role?.color || '#263746';
  const roleName = user?.roleName || role?.name || 'Operator';
  const canOpenSettings = hasAccess('/settings');

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-[#F3F5F7]">
        <AppSidebar />
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Navigation Bar — Clean White with Industrial Border */}
          <header className="h-14 border-b border-[#E2E8F0] bg-white flex items-center px-4 sticky top-0 z-20 shadow-[0_1px_2px_rgba(38,55,70,0.04)]">
            <SidebarTrigger className="mr-3 text-[#263746] hover:bg-[#F3F5F7]" />

            <div className="flex items-center justify-between w-full min-w-0 gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  {company?.logoUrl && (
                    <img
                      src={company.logoUrl}
                      alt={company.companyName || 'Aparna RMC'}
                      className="h-7 w-7 object-contain rounded border border-[#E2E8F0] bg-[#F3F5F7] p-0.5 hidden sm:block"
                    />
                  )}
                  <h1 className="text-sm sm:text-base font-bold text-[#263746] truncate">
                    {company?.companyName || 'Aparna RMC'} <span className="font-normal text-[#64748B] hidden md:inline">• Operations</span>
                  </h1>
                </div>

                {/* Plant Dropdown (All Plants + DB Plants) for Super Admin & Admin, Locked Badge for Single-Plant Users */}
                {hasAllPlantsAccess ? (
                  <div className="flex items-center gap-1.5">
                    <Select
                      value={activePlant?.id || 'all'}
                      onValueChange={switchPlant}
                      onOpenChange={(open) => {
                        if (open) refreshPlants();
                      }}
                    >
                      <SelectTrigger
                        className="h-8 min-w-[180px] max-w-[290px] bg-[#F3F5F7] border-[#E2E8F0] hover:border-[#F28C00]/60 text-[#263746] text-xs font-semibold gap-1.5"
                        title="Select Plant (All Plants or specific plant from database)"
                      >
                        <Factory className="h-3.5 w-3.5 text-[#F28C00] shrink-0" />
                        <SelectValue placeholder="All Plants" />
                      </SelectTrigger>
                      <SelectContent className="bg-white border-[#E2E8F0]">
                        <SelectItem value="all">
                          All Plants (Default)
                        </SelectItem>
                        {plants.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name} ({p.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#F3F5F7] text-xs text-[#263746] border border-[#E2E8F0]">
                    <Factory className="h-3.5 w-3.5 text-[#F28C00] shrink-0" />
                    <span className="font-semibold truncate max-w-[200px]">{activePlant?.name || 'Plant 01 • Shamshabad'}</span>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 border-[#56A9E8]/50 text-[#263746] bg-[#56A9E8]/15">
                      Assigned
                    </Badge>
                  </div>
                )}
              </div>

              {/* Right Utility & User Bar */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-[#64748B] hover:text-[#263746] hover:bg-[#F3F5F7] relative"
                  title="System Telemetry Notifications"
                  onClick={() =>
                    toast.info('System Telemetry Active', {
                      description: `Connected to ${activePlant?.id === 'all' ? 'All Plants' : activePlant?.name || 'Assigned Plant'} • Hardware & MySQL Sync Online`,
                    })
                  }
                >
                  <Bell className="h-4 w-4" />
                  <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#F28C00]" />
                </Button>

                {canOpenSettings && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-[#64748B] hover:text-[#263746] hover:bg-[#F3F5F7]"
                    title="Company Settings"
                    onClick={() => navigate('/settings')}
                  >
                    <Settings className="h-4 w-4" />
                  </Button>
                )}

                {user ? (
                  <div className="flex items-center gap-2 sm:gap-2.5 pl-2 ml-1 border-l border-[#E2E8F0]">
                    <div className="hidden sm:flex flex-col items-end text-right">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-[#263746] truncate max-w-[130px]">
                          {user.name}
                        </span>
                        <Badge
                          variant="outline"
                          className="text-[10px] px-1.5 py-0 h-4 border leading-none font-semibold"
                          style={{ borderColor: `${roleColor}50`, color: roleColor, backgroundColor: `${roleColor}12` }}
                        >
                          {roleName}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-[#64748B]">
                        {user.shift || user.department || 'Operations'}
                      </span>
                    </div>

                    <div
                      className="h-8 w-8 rounded-full flex items-center justify-center font-bold text-xs text-white shadow-sm ring-1 ring-[#E2E8F0]"
                      style={{ backgroundColor: roleColor }}
                      title={`${user.name} (${roleName})`}
                    >
                      {user.name ? user.name.slice(0, 2).toUpperCase() : 'OP'}
                    </div>

                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => navigate('/login')}
                      className="h-8 w-8 text-[#64748B] hover:text-[#F28C00] hover:bg-[#F3F5F7] hidden sm:flex"
                      title="Switch User / Login Portal"
                    >
                      <ArrowRightLeft className="h-4 w-4" />
                    </Button>

                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleLogout}
                      className="h-8 w-8 text-[#64748B] hover:text-red-600 hover:bg-red-50"
                      title="Sign Out"
                    >
                      <LogOut className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => navigate('/login')}
                    className="h-8 text-xs font-medium"
                  >
                    Sign In
                  </Button>
                )}
              </div>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-6 bg-[#F3F5F7] min-w-0">
            {children}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
