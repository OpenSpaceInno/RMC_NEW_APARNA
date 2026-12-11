import { useEffect, useMemo, useState } from "react";
import {
  LayoutDashboard,
  Truck,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Factory,
  Camera,
  RefreshCw,
  Search,
  Calendar,
  Eye,
  X,
  SlidersHorizontal,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { useDashboard, DashboardAllowedComponents, DashboardDateRange, GateMovementPhoto } from "@/hooks/useDashboard";
import { useAuth } from "@/contexts/AuthContext";
import { api, getAuthStorage } from "@/lib/api";
import { toast } from "sonner";

function resolveProxyImageUrl(url?: string) {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) {
    return url;
  }
  const backendBase = (
    import.meta.env.VITE_API_URL ||
    (import.meta.env.DEV ? "http://localhost:3002/api" : "/api")
  ).replace(/\/api$/, "");
  const full = `${backendBase}${url.startsWith("/") ? "" : "/"}${url}`;
  const token = getAuthStorage()?.getItem("rmc_auth_token");
  if (token && full.includes("/api/") && !full.includes("token=")) {
    return `${full}${full.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
  }
  return full;
}

function formatDateTime(ts: string | null | undefined) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const DATE_RANGE_OPTIONS: Array<{ value: DashboardDateRange; label: string }> = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "all", label: "All Time" },
];

const ADMIN_DASHBOARD_COMPONENTS: Array<{
  key: keyof DashboardAllowedComponents;
  perm: string;
  title: string;
  description: string;
}> = [
  {
    key: "kpiSummary",
    perm: "dashboard:kpi_summary",
    title: "KPI Summary Cards",
    description: "Vehicles IN, Vehicles OUT, Completed Trips & Plant FTP Capture count cards",
  },
  {
    key: "plantChart",
    perm: "dashboard:plant_chart",
    title: "Plant-Wise Movement Chart",
    description: "Bar chart comparing Vehicles IN, OUT, and Completed Trips across plants",
  },
  {
    key: "plantTable",
    perm: "dashboard:plant_table",
    title: "Plant-Wise & Total Summary Table",
    description: "Plant breakdown table with consolidated Total All Plants row",
  },
  {
    key: "vehicleTrips",
    perm: "dashboard:vehicle_trips",
    title: "Vehicle Trip Counts Table",
    description: "Plant-Wise Vehicle Trips and Total Across All Plants completion tables",
  },
  {
    key: "recentCaptures",
    perm: "dashboard:recent_captures",
    title: "Recent Gate Captures & FTP Evidence",
    description: "Recent IN/OUT movements with clickable Entry & Exit Gate FTP photo previews",
  },
];

const Dashboard = () => {
  const { activePlant, hasAllPlantsAccess, isSuperAdmin, switchPlant } = useAuth();
  const {
    summary,
    plantWise,
    vehicleTripsByPlant,
    vehicleTripsTotal,
    recentMovements,
    allowedComponents,
    dateRange,
    setDateRange,
    effectivePlantId,
    loading,
    error,
    lastUpdated,
    refresh,
  } = useDashboard();

  const [vehicleSearch, setVehicleSearch] = useState("");
  const [showAdminControls, setShowAdminControls] = useState(false);
  const [adminRolePerms, setAdminRolePerms] = useState<string[] | null>(null);
  const [savingAdminPerms, setSavingAdminPerms] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) return;
    api.getRoles()
      .then((rolesList) => {
        if (!Array.isArray(rolesList)) return;
        const adminRole = rolesList.find((r) => r.id === "admin");
        if (adminRole) {
          setAdminRolePerms(Array.isArray(adminRole.permissions) ? adminRole.permissions : []);
        }
      })
      .catch(() => {});
  }, [isSuperAdmin]);

  const isAdminComponentEnabled = (perm: string) => {
    if (!adminRolePerms) return true;
    return adminRolePerms.includes(perm);
  };

  const activeAdminComponentCount = useMemo(
    () => ADMIN_DASHBOARD_COMPONENTS.filter((c) => isAdminComponentEnabled(c.perm)).length,
    [adminRolePerms]
  );

  const persistAdminDashboardPermissions = async (nextDashboardPerms: string[], toastLabel: string) => {
    setSavingAdminPerms(true);
    try {
      const rolesList = await api.getRoles();
      const adminRole = Array.isArray(rolesList) ? rolesList.find((r) => r.id === "admin") : null;
      const basePerms = (adminRole?.permissions || adminRolePerms || []).filter(
        (p: string) => !String(p).startsWith("dashboard:")
      );
      const updatedPerms = [...basePerms, ...nextDashboardPerms, "dashboard:configured"];
      await api.updateRole("admin", {
        name: adminRole?.name || "Admin",
        description: adminRole?.description,
        color: adminRole?.color,
        modules: adminRole?.modules,
        permissions: updatedPerms,
      });
      setAdminRolePerms(updatedPerms);
      toast.success(toastLabel);
    } catch (err: any) {
      toast.error("Failed to update Admin dashboard access", {
        description: err?.message || "Server error",
      });
    } finally {
      setSavingAdminPerms(false);
    }
  };

  const handleToggleAdminComponent = async (comp: (typeof ADMIN_DASHBOARD_COMPONENTS)[number], enabled: boolean) => {
    const currentDashboardPerms = ADMIN_DASHBOARD_COMPONENTS
      .filter((c) => (c.perm === comp.perm ? enabled : isAdminComponentEnabled(c.perm)))
      .map((c) => c.perm);
    await persistAdminDashboardPermissions(
      currentDashboardPerms,
      `${enabled ? "Activated" : "Deactivated"} "${comp.title}" for Admin`
    );
  };

  const handleBulkAdminComponents = async (activateAll: boolean) => {
    const nextDashboardPerms = activateAll ? ADMIN_DASHBOARD_COMPONENTS.map((c) => c.perm) : [];
    await persistAdminDashboardPermissions(
      nextDashboardPerms,
      activateAll ? "Activated all Admin Dashboard components" : "Deactivated all Admin Dashboard components"
    );
  };

  const canShow = (key: keyof DashboardAllowedComponents) => isSuperAdmin || allowedComponents[key];
  const hasAnyVisibleComponent = ADMIN_DASHBOARD_COMPONENTS.some((c) => canShow(c.key));

  const filteredPlantVehicleTrips = useMemo(() => {
    const q = vehicleSearch.trim().toUpperCase();
    if (!q) return vehicleTripsByPlant;
    return vehicleTripsByPlant.filter(
      (item) =>
        item.vehicleRegNo.toUpperCase().includes(q) ||
        item.plantName.toUpperCase().includes(q)
    );
  }, [vehicleTripsByPlant, vehicleSearch]);

  const filteredTotalVehicleTrips = useMemo(() => {
    const q = vehicleSearch.trim().toUpperCase();
    if (!q) return vehicleTripsTotal;
    return vehicleTripsTotal.filter(
      (item) =>
        item.vehicleRegNo.toUpperCase().includes(q) ||
        item.plantsVisited.some((p) => p.toUpperCase().includes(q))
    );
  }, [vehicleTripsTotal, vehicleSearch]);

  const chartData = useMemo(
    () =>
      plantWise.map((p) => ({
        name: p.plantName.split("•")[0]?.trim() || p.plantCode || p.plantName,
        fullName: p.plantName,
        "Vehicles IN": p.totalIn,
        "Vehicles OUT": p.vehiclesOut,
        "Completed Trips": p.completedTrips,
        "Currently Inside": p.vehiclesCurrentlyIn,
      })),
    [plantWise]
  );

  const openPhotoLightbox = (photo: GateMovementPhoto, vehicleNo: string, stage: string) => {
    const resolvedUrl = resolveProxyImageUrl(photo.httpProxyUrl);
    if (!resolvedUrl) return;
    setPreviewPhoto({
      url: resolvedUrl,
      title: `${vehicleNo} • ${stage}`,
      subtitle: photo.remotePath || photo.filename || photo.cameraName || "Plant FTP Capture",
    });
  };

  const scopeLabel =
    effectivePlantId === "all"
      ? `All Plants (${summary.totalPlants})`
      : activePlant?.name || effectivePlantId;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-lg bg-[#263746] flex items-center justify-center shrink-0 border-b-2 border-[#F28C00] shadow-xs">
            <LayoutDashboard className="h-5 w-5 text-[#F28C00]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-[#263746] tracking-tight">
                Vehicle Movement &amp; Trip Analytics Dashboard
              </h1>
              <Badge
                variant="outline"
                className="bg-[#56A9E8]/15 text-[#263746] border-[#56A9E8]/40 text-xs font-semibold"
              >
                <Factory className="h-3 w-3 mr-1 text-[#F28C00]" />
                {scopeLabel}
              </Badge>
            </div>
            <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
              Live Vehicle IN, Vehicle OUT, and Trip Completions tracked from Weighbridge Gate Captures &amp; Plant FTP Storage.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-white border border-[#E2E8F0] rounded-lg p-1 shadow-xs">
            <Calendar className="h-3.5 w-3.5 text-[#64748B] ml-2 mr-1.5" />
            {DATE_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDateRange(opt.value)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  dateRange === opt.value
                    ? "bg-[#F28C00] text-white"
                    : "text-[#64748B] hover:text-[#263746] hover:bg-[#F3F5F7]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={loading}
            className="bg-white border-[#E2E8F0] text-[#263746] hover:bg-[#F3F5F7]"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>

          {isSuperAdmin && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowAdminControls((v) => !v)}
              className={
                showAdminControls
                  ? "bg-[#263746] text-white hover:bg-[#1E2C38]"
                  : "bg-[#F28C00] text-white hover:bg-[#D97C00]"
              }
            >
              <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
              <span>Admin Components ({activeAdminComponentCount}/{ADMIN_DASHBOARD_COMPONENTS.length})</span>
            </Button>
          )}
        </div>
      </div>

      {/* Super Admin Component Access Control Panel */}
      {isSuperAdmin && showAdminControls && (
        <Card className="bg-white border-[#F28C00]/40 shadow-sm">
          <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0]">
            <div className="flex items-start gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-[#263746] flex items-center justify-center shrink-0">
                <ShieldCheck className="h-4 w-4 text-[#F28C00]" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-[#263746]">
                  Admin Dashboard Component Access Controls
                </CardTitle>
                <CardDescription className="text-xs text-[#64748B]">
                  Activate or deactivate individual Dashboard components for the Admin role. Deactivated components are hidden and blocked at the API level for Admin.
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingAdminPerms}
                onClick={() => handleBulkAdminComponents(true)}
                className="text-xs h-8"
              >
                Activate All
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingAdminPerms}
                onClick={() => handleBulkAdminComponents(false)}
                className="text-xs h-8 text-red-700 border-red-200 hover:bg-red-50"
              >
                Deactivate All
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {ADMIN_DASHBOARD_COMPONENTS.map((comp) => {
              const active = isAdminComponentEnabled(comp.perm);
              return (
                <div
                  key={comp.perm}
                  className={`rounded-lg border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                    active ? "border-emerald-200 bg-emerald-50/40" : "border-[#E2E8F0] bg-[#F3F5F7]/70"
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-[#263746]">{comp.title}</span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] px-1.5 py-0 h-4 ${
                          active
                            ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                            : "bg-slate-200 text-slate-700 border-slate-300"
                        }`}
                      >
                        {active ? "Active" : "Deactivated"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-[#64748B] leading-snug">{comp.description}</p>
                  </div>
                  <Switch
                    checked={active}
                    disabled={savingAdminPerms}
                    onCheckedChange={(checked) => handleToggleAdminComponent(comp, checked)}
                  />
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {!hasAnyVisibleComponent && !isSuperAdmin && (
        <Card className="bg-white border-amber-200">
          <CardContent className="py-12 text-center space-y-2">
            <ShieldAlert className="h-9 w-9 text-[#F28C00] mx-auto" />
            <h2 className="text-base font-bold text-[#263746]">Dashboard Components Deactivated</h2>
            <p className="text-xs text-[#64748B] max-w-md mx-auto">
              Super Admin has currently deactivated dashboard components for the Admin role. Please contact Super Admin to activate them.
            </p>
          </CardContent>
        </Card>
      )}

      {error && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-3 text-xs text-red-700 font-medium">
            {error}
          </CardContent>
        </Card>
      )}

      {/* Top Summary KPI Cards (Total Plants or Selected Plant) */}
      {canShow("kpiSummary") && (
      <div className="space-y-2">
        {isSuperAdmin && !isAdminComponentEnabled("dashboard:kpi_summary") && (
          <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
            KPI Summary Cards • Deactivated for Admin
          </Badge>
        )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="bg-white border-[#E2E8F0] shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide text-[#64748B] flex items-center justify-between">
              <span>Vehicles IN</span>
              <ArrowDownToLine className="h-4 w-4 text-[#56A9E8]" />
            </CardDescription>
            <CardTitle className="text-3xl font-bold text-[#F28C00] tabular-nums">
              {summary.vehiclesCurrentlyIn}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 flex items-center justify-between text-xs text-[#64748B]">
            <span>Currently inside plant(s)</span>
            <Badge variant="outline" className="font-mono text-[11px] bg-[#56A9E8]/10 text-[#263746] border-[#56A9E8]/30">
              {summary.totalIn} Total Entries
            </Badge>
          </CardContent>
        </Card>

        <Card className="bg-white border-[#E2E8F0] shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide text-[#64748B] flex items-center justify-between">
              <span>Vehicles OUT</span>
              <ArrowUpFromLine className="h-4 w-4 text-[#263746]" />
            </CardDescription>
            <CardTitle className="text-3xl font-bold text-[#263746] tabular-nums">
              {summary.vehiclesOut}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 flex items-center justify-between text-xs text-[#64748B]">
            <span>Total exits recorded</span>
            <Badge variant="outline" className="font-mono text-[11px] bg-amber-50 text-amber-800 border-amber-200">
              {summary.vehiclesCurrentlyOut ?? 0} Out on Trip
            </Badge>
          </CardContent>
        </Card>

        <Card className="bg-white border-[#E2E8F0] shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide text-[#64748B] flex items-center justify-between">
              <span>Completed Trips</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </CardDescription>
            <CardTitle className="text-3xl font-bold text-emerald-600 tabular-nums">
              {summary.completedTrips}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 flex items-center justify-between text-xs text-[#64748B]">
            <span>Full IN → OUT cycles</span>
            <Badge variant="outline" className="font-mono text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200">
              {summary.uniqueVehicles} Unique Vehicles
            </Badge>
          </CardContent>
        </Card>

        <Card className="bg-white border-[#E2E8F0] shadow-xs">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide text-[#64748B] flex items-center justify-between">
              <span>Plant FTP Captures</span>
              <Camera className="h-4 w-4 text-[#F28C00]" />
            </CardDescription>
            <CardTitle className="text-3xl font-bold text-[#F28C00] tabular-nums">
              {summary.totalPhotos}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 flex items-center justify-between text-xs text-[#64748B]">
            <span>Entry &amp; Exit Gate photos</span>
            <Badge variant="outline" className="font-mono text-[11px] bg-amber-50 text-amber-800 border-amber-200">
              {summary.totalPlants} {summary.totalPlants === 1 ? "Plant" : "Plants"}
            </Badge>
          </CardContent>
        </Card>
      </div>
      </div>
      )}

      {/* Plant-Wise Chart & Breakdown Table */}
      {(canShow("plantChart") || canShow("plantTable")) && (
      <div className="grid gap-6 lg:grid-cols-12">
        {canShow("plantChart") && (
        <Card className={`${canShow("plantTable") ? "lg:col-span-5" : "lg:col-span-12"} bg-white border-[#E2E8F0] shadow-xs`}>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base font-bold text-[#263746]">
                Plant-Wise Movement Comparison
              </CardTitle>
              {isSuperAdmin && !isAdminComponentEnabled("dashboard:plant_chart") && (
                <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                  Deactivated for Admin
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs text-[#64748B]">
              Vehicles IN, Vehicles OUT, and Completed Trips across plants
            </CardDescription>
          </CardHeader>
          <CardContent>
            {chartData.length === 0 ? (
              <div className="h-[270px] flex flex-col items-center justify-center text-center text-xs text-[#64748B] border border-dashed border-[#E2E8F0] rounded-lg">
                <Factory className="h-8 w-8 mb-2 text-[#CBD5E1]" />
                No plants or captures recorded yet.
              </div>
            ) : (
              <div className="h-[270px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 10, right: 12, left: -12, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748B" }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748B" }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        borderColor: "#E2E8F0",
                        borderRadius: "8px",
                        fontSize: "12px",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="Vehicles IN" fill="#56A9E8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Vehicles OUT" fill="#263746" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Completed Trips" fill="#F28C00" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
        )}

        {canShow("plantTable") && (
        <Card className={`${canShow("plantChart") ? "lg:col-span-7" : "lg:col-span-12"} bg-white border-[#E2E8F0] shadow-xs`}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-bold text-[#263746]">
                  Plant-Wise &amp; Total Summary
                </CardTitle>
                {isSuperAdmin && !isAdminComponentEnabled("dashboard:plant_table") && (
                  <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                    Deactivated for Admin
                  </Badge>
                )}
              </div>
              <CardDescription className="text-xs text-[#64748B]">
                {hasAllPlantsAccess
                  ? "Click any plant row to focus, or select All Plants in the top bar"
                  : "Showing telemetry for your assigned plant"}
              </CardDescription>
            </div>
            {hasAllPlantsAccess && effectivePlantId !== "all" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => switchPlant("all")}
                className="text-xs h-7"
              >
                Show All Plants
              </Button>
            )}
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-[#F3F5F7]">
                  <TableRow>
                    <TableHead className="text-xs font-semibold text-[#263746]">Plant</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">Inside Now</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">Total IN</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">OUT</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">Completed Trips</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">Vehicles</TableHead>
                    <TableHead className="text-xs font-semibold text-[#263746] text-right">FTP Photos</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plantWise.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-xs text-[#64748B]">
                        No plants configured yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    <>
                      {plantWise.map((p) => (
                        <TableRow
                          key={p.plantId}
                          onClick={() => hasAllPlantsAccess && switchPlant(p.plantId)}
                          className={hasAllPlantsAccess ? "cursor-pointer hover:bg-[#F3F5F7]/70" : ""}
                        >
                          <TableCell>
                            <div className="font-semibold text-xs text-[#263746]">{p.plantName}</div>
                            <div className="text-[10px] text-[#64748B] font-mono">{p.plantCode}</div>
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold text-xs text-[#56A9E8] tabular-nums">
                            {p.vehiclesCurrentlyIn}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-[#263746] tabular-nums">
                            {p.totalIn}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-[#263746] tabular-nums">
                            {p.vehiclesOut}
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold text-xs text-[#F28C00] tabular-nums">
                            {p.completedTrips}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-[#263746] tabular-nums">
                            {p.uniqueVehicles}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-[#64748B] tabular-nums">
                            {p.totalPhotos}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-[#263746] hover:bg-[#263746]">
                        <TableCell className="text-xs font-bold text-white">
                          Total ({plantWise.length} {plantWise.length === 1 ? "Plant" : "Plants"})
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-[#56A9E8] tabular-nums">
                          {summary.vehiclesCurrentlyIn}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-white tabular-nums">
                          {summary.totalIn}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-white tabular-nums">
                          {summary.vehiclesOut}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-[#F28C00] tabular-nums">
                          {summary.completedTrips}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-white tabular-nums">
                          {summary.uniqueVehicles}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-white tabular-nums">
                          {summary.totalPhotos}
                        </TableCell>
                      </TableRow>
                    </>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
        )}
      </div>
      )}

      {/* Vehicle-Wise Completed Trips Breakdown (Plant-Wise + Total Across All Plants) */}
      {canShow("vehicleTrips") && (
      <Card className="bg-white border-[#E2E8F0] shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-bold text-[#263746] flex items-center gap-2 flex-wrap">
              <Truck className="h-4 w-4 text-[#F28C00]" />
              <span>Vehicle Trip Counts (Plant-Wise &amp; Total Across All Plants)</span>
              {isSuperAdmin && !isAdminComponentEnabled("dashboard:vehicle_trips") && (
                <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                  Deactivated for Admin
                </Badge>
              )}
            </CardTitle>
            <CardDescription className="text-xs text-[#64748B]">
              Shows how many trips each vehicle has completed per plant and consolidated across all plants
            </CardDescription>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
            <Input
              value={vehicleSearch}
              onChange={(e) => setVehicleSearch(e.target.value)}
              placeholder="Search vehicle or plant..."
              className="pl-8 h-8 text-xs"
            />
          </div>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="plant-wise" className="space-y-4">
            <TabsList className="bg-[#F3F5F7]">
              <TabsTrigger value="plant-wise" className="text-xs">
                Plant-Wise Vehicle Trips ({filteredPlantVehicleTrips.length})
              </TabsTrigger>
              <TabsTrigger value="total-plants" className="text-xs">
                Total Across All Plants ({filteredTotalVehicleTrips.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="plant-wise" className="mt-0">
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                <Table>
                  <TableHeader className="bg-[#F3F5F7]">
                    <TableRow>
                      <TableHead className="text-xs font-semibold text-[#263746]">Vehicle Number</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Plant</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">IN Count</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">OUT Count</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">Completed Trips</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Current Status</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Last Entry</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Last Exit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPlantVehicleTrips.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-xs text-[#64748B]">
                          No vehicle captures recorded yet. Click "Capture Vehicle View" in Weighbridge to log Entry &amp; Exit gate captures.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredPlantVehicleTrips.map((row) => (
                        <TableRow key={`${row.plantId}-${row.vehicleRegNo}`}>
                          <TableCell className="font-mono font-bold text-xs text-[#263746]">
                            {row.vehicleRegNo}
                          </TableCell>
                          <TableCell className="text-xs text-[#263746]">{row.plantName}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">{row.inCount}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">{row.outCount}</TableCell>
                          <TableCell className="text-right font-mono font-bold text-xs text-[#F28C00] tabular-nums">
                            {row.completedTrips}
                          </TableCell>
                          <TableCell>
                            {row.currentStatus === "in" ? (
                              <Badge className="bg-[#56A9E8]/15 text-[#263746] border-[#56A9E8]/40 text-[10px]" variant="outline">
                                IN PLANT
                              </Badge>
                            ) : row.currentStatus === "out" ? (
                              <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]" variant="outline">
                                OUT (ON TRIP)
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]" variant="outline">
                                TRIP COMPLETED
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-[#64748B]">{formatDateTime(row.lastEntryTime)}</TableCell>
                          <TableCell className="text-xs text-[#64748B]">{formatDateTime(row.lastExitTime)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>

            <TabsContent value="total-plants" className="mt-0">
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                <Table>
                  <TableHeader className="bg-[#F3F5F7]">
                    <TableRow>
                      <TableHead className="text-xs font-semibold text-[#263746]">Vehicle Number</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Plants Visited</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">Total IN</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">Total OUT</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746] text-right">Total Completed Trips</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Status</TableHead>
                      <TableHead className="text-xs font-semibold text-[#263746]">Last Activity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTotalVehicleTrips.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-xs text-[#64748B]">
                          No vehicle trips recorded yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredTotalVehicleTrips.map((row) => (
                        <TableRow key={row.vehicleRegNo}>
                          <TableCell className="font-mono font-bold text-xs text-[#263746]">
                            {row.vehicleRegNo}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {row.plantsVisited.map((pn) => (
                                <Badge key={pn} variant="outline" className="text-[10px] bg-[#F3F5F7] text-[#263746]">
                                  {pn}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">{row.inCount}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">{row.outCount}</TableCell>
                          <TableCell className="text-right font-mono font-bold text-xs text-[#F28C00] tabular-nums">
                            {row.completedTrips}
                          </TableCell>
                          <TableCell>
                            {row.currentStatus === "in" ? (
                              <Badge className="bg-[#56A9E8]/15 text-[#263746] border-[#56A9E8]/40 text-[10px]" variant="outline">
                                IN PLANT
                              </Badge>
                            ) : row.currentStatus === "out" ? (
                              <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]" variant="outline">
                                OUT (ON TRIP)
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]" variant="outline">
                                TRIP COMPLETED
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-[#64748B]">{formatDateTime(row.lastActivityTime)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      )}

      {/* Recent Weighbridge Captures & Entry/Exit FTP Photos */}
      {canShow("recentCaptures") && (
      <Card className="bg-white border-[#E2E8F0] shadow-xs">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="text-base font-bold text-[#263746]">
                Recent Gate Captures &amp; Plant FTP Evidence
              </CardTitle>
              {isSuperAdmin && !isAdminComponentEnabled("dashboard:recent_captures") && (
                <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                  Deactivated for Admin
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs text-[#64748B]">
              Entry Gate &amp; Exit Gate photos stored per plant from Weighbridge Capture View
            </CardDescription>
          </div>
          {lastUpdated && (
            <span className="text-[11px] text-[#64748B]">
              Updated {lastUpdated.toLocaleTimeString()}
            </span>
          )}
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-[#F3F5F7]">
                <TableRow>
                  <TableHead className="text-xs font-semibold text-[#263746]">Vehicle</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Plant</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Status</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Entry Time</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Exit Time</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Entry Gate / Exit Gate FTP Photos</TableHead>
                  <TableHead className="text-xs font-semibold text-[#263746]">Operator</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentMovements.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-xs text-[#64748B]">
                      No recent gate movements logged yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  recentMovements.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="font-mono font-bold text-xs text-[#263746]">
                        {m.vehicleRegNo}
                      </TableCell>
                      <TableCell className="text-xs text-[#263746]">{m.plantName}</TableCell>
                      <TableCell>
                        {m.status === "in" ? (
                          <Badge className="bg-[#56A9E8]/15 text-[#263746] border-[#56A9E8]/40 text-[10px]" variant="outline">
                            IN PLANT
                          </Badge>
                        ) : m.status === "out" ? (
                          <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]" variant="outline">
                            OUT (ON TRIP)
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]" variant="outline">
                            TRIP COMPLETED {m.tripPattern ? `(${m.tripPattern})` : ""}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-[#64748B]">{formatDateTime(m.entryTime)}</TableCell>
                      <TableCell className="text-xs text-[#64748B]">{formatDateTime(m.exitTime)}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1.5">
                          {m.entryPhotos.map((ph, idx) => (
                            <Button
                              key={`in-${m.id}-${idx}`}
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openPhotoLightbox(ph, m.vehicleRegNo, `IN • ${ph.gateType || "Gate"}`)}
                              className="h-6 px-2 text-[10px] gap-1 bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100"
                              title={ph.remotePath || ph.filename}
                            >
                              <Eye className="h-3 w-3" />
                              <span>IN: {ph.cameraName || ph.gateType || `Cam ${idx + 1}`}</span>
                            </Button>
                          ))}
                          {m.exitPhotos.map((ph, idx) => (
                            <Button
                              key={`out-${m.id}-${idx}`}
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openPhotoLightbox(ph, m.vehicleRegNo, `OUT • ${ph.gateType || "Gate"}`)}
                              className="h-6 px-2 text-[10px] gap-1 bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100"
                              title={ph.remotePath || ph.filename}
                            >
                              <Eye className="h-3 w-3" />
                              <span>OUT: {ph.cameraName || ph.gateType || `Cam ${idx + 1}`}</span>
                            </Button>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-[#64748B]">{m.operatorName || "Operator"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      )}

      {/* Lightbox Modal for Entry / Exit FTP Photo Preview */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-w-3xl w-full bg-[#263746] rounded-xl overflow-hidden border border-white/20 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 text-white">
              <div>
                <div className="text-sm font-bold">{previewPhoto.title}</div>
                <div className="text-[11px] font-mono text-white/75">{previewPhoto.subtitle}</div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="text-white/70 hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-2 bg-black flex items-center justify-center">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[75vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
