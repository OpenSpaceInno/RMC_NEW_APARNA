import {
  LayoutDashboard,
  Scale,
  Settings,
  LogOut,
  ArrowRightLeft,
  Factory,
  Users,
  Building2,
} from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useCompany } from "@/contexts/CompanyContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

const operationsItems = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard, dashboardAllowed: true },
  { title: "Weighbridge", url: "/weighbridge", icon: Scale, dashboardAllowed: false },
];

const adminItems = [
  { title: "Plant Management", url: "/plants", icon: Factory },
  { title: "User Management", url: "/users", icon: Users },
  { title: "Device Config", url: "/device-config", icon: Settings },
  { title: "Company Settings", url: "/settings", icon: Building2 },
];

export function AppSidebar() {
  const { open } = useSidebar();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, role, isSuperAdmin, hasAllPlantsAccess, logout, hasAccess, activePlant } = useAuth();
  const { company } = useCompany();

  const isAdminRole = String(user?.roleId || role?.id || '').toLowerCase() === 'admin';
  const canViewDashboardNav = isSuperAdmin || isAdminRole;
  const visibleOperations = operationsItems.filter(
    (item) => (!item.dashboardAllowed || canViewDashboardNav) && hasAccess(item.url)
  );
  const visibleAdmin = adminItems.filter((item) => hasAccess(item.url));

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const roleColor = user?.roleColor || role?.color || '#56A9E8';
  const roleName = user?.roleName || role?.name || 'Operator';
  const brandName = company?.companyName || 'Aparna RMC';

  return (
    <Sidebar className={open ? "w-64 border-r border-[#1C2A36]" : "w-16 border-r border-[#1C2A36]"} collapsible="icon">
      <SidebarHeader className="border-b border-white/10 px-4 py-3.5 bg-[#263746]">
        <NavLink to={canViewDashboardNav ? "/dashboard" : "/weighbridge"} className="block focus:outline-none">
          {open ? (
            <div className="flex items-center gap-2.5">
              {company?.logoUrl ? (
                <div className="h-9 w-9 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 shadow-sm">
                  <img src={company.logoUrl} alt={brandName} className="h-full w-full object-contain" />
                </div>
              ) : (
                <div className="h-9 w-9 rounded-lg bg-[#F28C00] flex items-center justify-center shrink-0 shadow-sm">
                  <Factory className="h-5 w-5 text-white" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-bold text-white truncate">{brandName}</h2>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                </div>
                <p className="text-[11px] text-white/70 truncate">
                  {(isSuperAdmin || hasAllPlantsAccess) && (!activePlant || activePlant.id === 'all')
                    ? 'All Plants • Enterprise'
                    : `${activePlant?.code || 'PLANT_001'} • ${activePlant?.name.split('•')[1]?.trim() || activePlant?.name || 'Assigned Plant'}`}
                </p>
              </div>
            </div>
          ) : (
            <div className="h-8 w-8 rounded-lg bg-[#F28C00] flex items-center justify-center mx-auto shadow-sm">
              <span className="text-white font-bold text-xs">RMC</span>
            </div>
          )}
        </NavLink>
      </SidebarHeader>

      <SidebarContent className="bg-[#263746] text-white py-2">
        {/* Operations Group */}
        {visibleOperations.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel className={!open ? "sr-only" : "text-[10px] font-semibold uppercase tracking-wider text-white/50 px-3"}>
              Operations
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleOperations.map((item) => {
                  const isActive = location.pathname === item.url;
                  return (
                    <SidebarMenuItem key={item.title}>
                      <SidebarMenuButton asChild tooltip={item.title}>
                        <NavLink
                          to={item.url}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-all ${
                            isActive
                              ? "bg-white/10 text-white font-semibold border-l-[3px] border-[#F28C00] rounded-l-none"
                              : "text-white/80 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <item.icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#F28C00]" : "text-white/70"}`} />
                          {open && <span className="truncate">{item.title}</span>}
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {/* Administration Group */}
        {visibleAdmin.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel className={!open ? "sr-only" : "text-[10px] font-semibold uppercase tracking-wider text-white/50 px-3"}>
              Administration
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleAdmin.map((item) => {
                  const isActive = location.pathname === item.url || (item.url === '/settings' && location.pathname === '/company-settings');
                  return (
                    <SidebarMenuItem key={item.title}>
                      <SidebarMenuButton asChild tooltip={item.title}>
                        <NavLink
                          to={item.url}
                          className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-all ${
                            isActive
                              ? "bg-white/10 text-white font-semibold border-l-[3px] border-[#F28C00] rounded-l-none"
                              : "text-white/80 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <item.icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#F28C00]" : "text-white/70"}`} />
                          {open && <span className="truncate">{item.title}</span>}
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      {/* User Session Footer */}
      <SidebarFooter className="border-t border-white/10 p-3 bg-[#1E2C38]">
        {open ? (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              <div
                className="h-8 w-8 rounded-full flex items-center justify-center font-bold text-xs text-white shrink-0 shadow-sm ring-1 ring-white/20"
                style={{ backgroundColor: roleColor }}
              >
                {user?.name ? user.name.slice(0, 2).toUpperCase() : 'OP'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">
                  {user?.name || 'Operator'}
                </div>
                <div className="flex items-center gap-1 mt-0.5">
                  <Badge
                    variant="outline"
                    className="text-[10px] px-1.5 py-0 h-4 border border-white/20 bg-white/10 text-white/90 leading-none font-medium truncate max-w-[140px]"
                  >
                    {roleName}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] px-2 flex items-center justify-center gap-1 bg-white/10 border-white/15 text-white hover:bg-white/20 hover:text-white"
                onClick={() => navigate('/login')}
                title="Switch Operational Role"
              >
                <ArrowRightLeft className="h-3 w-3 text-[#56A9E8]" />
                <span>Switch</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-[11px] px-2 flex items-center justify-center gap-1 text-white/80 hover:text-white hover:bg-red-500/20"
                onClick={handleLogout}
                title="Sign Out"
              >
                <LogOut className="h-3 w-3 text-red-400" />
                <span>Sign Out</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 py-1">
            <button
              onClick={() => navigate('/login')}
              title={`Logged in as ${user?.name} (${roleName}). Click to switch.`}
              className="h-8 w-8 rounded-full flex items-center justify-center font-bold text-xs text-white shadow-sm ring-1 ring-white/25 hover:scale-105 transition-transform"
              style={{ backgroundColor: roleColor }}
            >
              {user?.name ? user.name.slice(0, 2).toUpperCase() : 'OP'}
            </button>
            <button
              onClick={handleLogout}
              title="Sign Out"
              className="text-white/70 hover:text-red-400 p-1 rounded hover:bg-white/10 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}
