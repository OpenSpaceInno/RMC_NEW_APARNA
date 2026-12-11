import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { User, Role } from '@/types/auth';
import type { Plant } from '@/types/plant';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Users,
  ShieldCheck,
  History,
  UserPlus,
  Plus,
  Edit3,
  Trash2,
  RefreshCw,
  Search,
  Database,
  ShieldAlert,
  Factory,
} from 'lucide-react';
import { toast } from 'sonner';

export const AVAILABLE_MODULES = [
  { path: '/', label: 'Dashboard / Home' },
  { path: '/weighbridge', label: 'Weighbridge' },
  { path: '/reports', label: 'Reports' },
  { path: '/plants', label: 'Plant Management' },
  { path: '/device-config', label: 'Device Configuration' },
  { path: '/settings', label: 'Company & Settings' },
  { path: '/users', label: 'User & Role Security' },
];

export const AVAILABLE_PERMISSIONS = [
  { id: 'all:manage', label: 'Super Admin Full Access (all:manage)', superOnly: true },
  { id: 'rbac:tab_users', label: 'RBAC: Personnel Tab' },
  { id: 'rbac:tab_roles', label: 'RBAC: Security Matrix Tab' },
  { id: 'rbac:tab_audit', label: 'RBAC: Audit Trail Tab' },
  { id: 'rbac:refresh', label: 'RBAC: Refresh Data' },
  { id: 'users:create', label: 'Users: Create User' },
  { id: 'users:edit', label: 'Users: Edit / Toggle Status' },
  { id: 'users:delete', label: 'Users: Delete User' },
  { id: 'users:print_images_control', label: 'Users: Print Images Toggle' },
  { id: 'roles:create', label: 'Roles: Create Custom Role' },
  { id: 'roles:edit', label: 'Roles: Edit Role Matrix' },
  { id: 'roles:delete', label: 'Roles: Delete Custom Role' },
  { id: 'rbac:audit_refresh', label: 'Audit: Refresh Trail' },
  { id: 'device:tab_cameras', label: 'Devices: Cameras Tab' },
  { id: 'device:tab_scale', label: 'Devices: Weighbridge Tab' },
  { id: 'device:tab_printers', label: 'Devices: Slip Printers Tab' },
  { id: 'device:tab_ftp', label: 'Devices: FTP Profiles Tab' },
  { id: 'settings:tab_profile', label: 'Settings: Company Profile Tab' },
  { id: 'settings:tab_branding', label: 'Settings: Branding & Logo Tab' },
  { id: 'settings:tab_security', label: 'Settings: Password & Security Tab' },
  { id: 'settings:save', label: 'Settings: Save Changes' },
  { id: 'dashboard:kpi_summary', label: 'Dashboard: KPI Summary Cards (IN/OUT/Trips)', superOnly: true },
  { id: 'dashboard:plant_chart', label: 'Dashboard: Plant-Wise Movement Chart', superOnly: true },
  { id: 'dashboard:plant_table', label: 'Dashboard: Plant-Wise & Total Summary Table', superOnly: true },
  { id: 'dashboard:vehicle_trips', label: 'Dashboard: Vehicle Trip Counts Table', superOnly: true },
  { id: 'dashboard:recent_captures', label: 'Dashboard: Recent Gate Captures & FTP Photos', superOnly: true },
];

export default function UserManagement() {
  const { user: currentUser, isSuperAdmin, hasAllPlantsAccess, hasPermission, plants: authPlants, activePlant, refreshPlants } = useAuth();

  const effectivePlantId = hasAllPlantsAccess
    ? (activePlant?.id || 'all')
    : (currentUser?.plantId && currentUser.plantId !== 'all' ? currentUser.plantId : (activePlant?.id || 'PL01'));

  const canUsersTab = isSuperAdmin || hasPermission('rbac:tab_users');
  const canRolesTab = isSuperAdmin || hasPermission('rbac:tab_roles');
  const canAuditTab = isSuperAdmin || hasPermission('rbac:tab_audit');

  const canRefresh = isSuperAdmin || hasPermission('rbac:refresh');
  const canCreateUser = isSuperAdmin || hasPermission('users:create');
  const canEditUser = isSuperAdmin || hasPermission('users:edit');
  const canDeleteUser = isSuperAdmin || hasPermission('users:delete');
  const canPrintImagesControl = isSuperAdmin || hasPermission('users:print_images_control');
  const canCreateRole = isSuperAdmin || hasPermission('roles:create');
  const canEditRole = isSuperAdmin || hasPermission('roles:edit');
  const canDeleteRole = isSuperAdmin || hasPermission('roles:delete');
  const canAuditRefresh = isSuperAdmin || hasPermission('rbac:audit_refresh');

  const permittedTabs = useMemo(() => {
    const list: string[] = [];
    if (canUsersTab) list.push('users');
    if (canRolesTab) list.push('roles');
    if (canAuditTab) list.push('audit');
    return list;
  }, [canUsersTab, canRolesTab, canAuditTab]);

  const [activeTab, setActiveTab] = useState(permittedTabs[0] || 'users');
  useEffect(() => {
    if (permittedTabs.length > 0 && !permittedTabs.includes(activeTab)) {
      setActiveTab(permittedTabs[0]);
    }
  }, [permittedTabs, activeTab]);

  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [dbPlants, setDbPlants] = useState<Plant[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [auditModuleFilter, setAuditModuleFilter] = useState('all');

  const plants = dbPlants.length > 0 ? dbPlants : authPlants;

  // User dialog
  const [userDialogOpen, setUserDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [userForm, setUserForm] = useState({
    username: '',
    name: '',
    email: '',
    password: '',
    roleId: 'weighbridge_operator',
    plantId: 'PL01',
    plantName: 'Plant 01 • Shamshabad Central',
    phone: '',
    department: 'Operations',
    shift: 'General',
    status: 'active' as 'active' | 'inactive' | 'suspended',
    allowPrintImages: false,
  });

  // Role dialog
  const [roleDialogOpen, setRoleDialogOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleForm, setRoleForm] = useState({
    name: '',
    description: '',
    color: 'blue',
    modules: ['/'] as string[],
    permissions: [] as string[],
  });

  const loadAllData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes, aRes, pRes] = await Promise.allSettled([
        api.getUsers(effectivePlantId !== 'all' ? { plantId: effectivePlantId } : undefined),
        api.getRoles(),
        api.getAuditLogs({ limit: 100 }),
        api.getPlants(),
      ]);
      if (uRes.status === 'fulfilled' && Array.isArray(uRes.value)) setUsers(uRes.value);
      if (rRes.status === 'fulfilled' && Array.isArray(rRes.value)) setRoles(rRes.value);
      if (aRes.status === 'fulfilled' && Array.isArray(aRes.value)) setAuditLogs(aRes.value);
      if (pRes.status === 'fulfilled' && Array.isArray(pRes.value)) setDbPlants(pRes.value);
      refreshPlants();
    } finally {
      setLoading(false);
    }
  }, [effectivePlantId, refreshPlants]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const filteredUsers = useMemo(() => {
    let list = users;
    if (effectivePlantId && effectivePlantId !== 'all') {
      list = list.filter((u) => u.plantId === effectivePlantId);
    }
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.roleName.toLowerCase().includes(q) ||
        (u.plantName || '').toLowerCase().includes(q)
    );
  }, [users, searchQuery, effectivePlantId]);

  const filteredAudits = useMemo(() => {
    if (auditModuleFilter === 'all') return auditLogs;
    return auditLogs.filter((a) => String(a.module || '').toLowerCase() === auditModuleFilter);
  }, [auditLogs, auditModuleFilter]);

  const resolveDefaultPlant = useCallback(() => {
    if (effectivePlantId && effectivePlantId !== 'all') {
      const found = plants.find((p) => p.id === effectivePlantId);
      return {
        id: effectivePlantId,
        name: found?.name || activePlant?.name || 'Assigned Plant',
      };
    }
    const first = plants[0];
    return {
      id: first?.id || 'PL01',
      name: first?.name || 'Plant 01 • Shamshabad Central',
    };
  }, [effectivePlantId, plants, activePlant]);

  // User CRUD
  const openCreateUser = () => {
    setEditingUser(null);
    const defaultRole = 'weighbridge_operator';
    const defPlant = resolveDefaultPlant();
    setUserForm({
      username: '',
      name: '',
      email: '',
      password: '',
      roleId: defaultRole,
      plantId: defPlant.id,
      plantName: defPlant.name,
      phone: '',
      department: 'Operations',
      shift: 'General',
      status: 'active',
      allowPrintImages: false,
    });
    setUserDialogOpen(true);
  };

  const openEditUser = (u: User) => {
    setEditingUser(u);
    const isTargetSuper = u.roleId === 'super_admin' || u.roleId === 'superadmin';
    const isTargetAllPlants = isTargetSuper || u.roleId === 'admin';
    const defPlant = resolveDefaultPlant();
    const assignedPlantId = isTargetAllPlants
      ? 'all'
      : (u.plantId && u.plantId !== 'all' ? u.plantId : defPlant.id);
    const matchedPlant = plants.find((p) => p.id === assignedPlantId);
    const assignedPlantName = isTargetSuper
      ? 'All Plants (Super Admin)'
      : isTargetAllPlants
        ? 'All Plants'
        : (matchedPlant?.name || u.plantName || defPlant.name);

    setUserForm({
      username: u.username,
      name: u.name,
      email: u.email,
      password: '',
      roleId: u.roleId,
      plantId: assignedPlantId,
      plantName: assignedPlantName,
      phone: u.phone || '',
      department: u.department || '',
      shift: u.shift || '',
      status: u.status,
      allowPrintImages: Boolean(u.allowPrintImages),
    });
    setUserDialogOpen(true);
  };

  const handleRoleChangeInForm = (nextRoleId: string) => {
    if (nextRoleId === 'super_admin' || nextRoleId === 'superadmin' || nextRoleId === 'admin') {
      const isSuper = nextRoleId !== 'admin';
      setUserForm((prev) => ({
        ...prev,
        roleId: nextRoleId,
        plantId: 'all',
        plantName: isSuper ? 'All Plants (Super Admin)' : 'All Plants',
      }));
    } else {
      setUserForm((prev) => {
        const defPlant = resolveDefaultPlant();
        const nextPlantId = prev.plantId && prev.plantId !== 'all' ? prev.plantId : defPlant.id;
        const matched = plants.find((p) => p.id === nextPlantId);
        return {
          ...prev,
          roleId: nextRoleId,
          plantId: nextPlantId,
          plantName: matched?.name || prev.plantName || defPlant.name,
        };
      });
    }
  };

  const handlePlantChangeInForm = (nextPlantId: string) => {
    const matched = plants.find((p) => p.id === nextPlantId);
    setUserForm((prev) => ({
      ...prev,
      plantId: nextPlantId,
      plantName: matched?.name || nextPlantId,
    }));
  };

  const handleSaveUser = async () => {
    try {
      const isTargetSuper = userForm.roleId === 'super_admin' || userForm.roleId === 'superadmin';
      const isTargetAllPlants = isTargetSuper || userForm.roleId === 'admin';
      const payload = {
        ...userForm,
        plantId: isTargetAllPlants ? 'all' : userForm.plantId,
        plantName: isTargetSuper ? 'All Plants (Super Admin)' : isTargetAllPlants ? 'All Plants' : userForm.plantName,
      };
      if (editingUser) {
        await api.updateUser(editingUser.id, payload);
        toast.success('User updated');
      } else {
        await api.createUser(payload);
        toast.success('User created');
      }
      setUserDialogOpen(false);
      window.dispatchEvent(new Event('rmc_auth_refresh'));
      loadAllData();
    } catch (err: any) {
      toast.error('Failed to save user', { description: err.message });
    }
  };

  const handleToggleUserStatus = async (u: User) => {
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      await api.updateUser(u.id, { status: nextStatus });
      toast.success(`User ${nextStatus === 'active' ? 'activated' : 'deactivated'}`);
      loadAllData();
    } catch (err: any) {
      toast.error('Failed to update status', { description: err.message });
    }
  };

  const handleTogglePrintImages = async (u: User, checked: boolean) => {
    try {
      await api.updateUser(u.id, { allowPrintImages: checked });
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, allowPrintImages: checked } : x)));
      window.dispatchEvent(new Event('rmc_auth_refresh'));
      toast.success(`Print Images ${checked ? 'enabled' : 'disabled'} for ${u.name}`);
    } catch (err: any) {
      toast.error('Failed to update Print Images access', { description: err.message });
    }
  };

  const handleDeleteUser = async (u: User) => {
    try {
      await api.deleteUser(u.id);
      toast.success('User deleted');
      loadAllData();
    } catch (err: any) {
      toast.error('Failed to delete user', { description: err.message });
    }
  };

  // Role CRUD
  const openCreateRole = () => {
    setEditingRole(null);
    setRoleForm({
      name: '',
      description: '',
      color: 'blue',
      modules: ['/'],
      permissions: [],
    });
    setRoleDialogOpen(true);
  };

  const openEditRole = (r: Role) => {
    setEditingRole(r);
    setRoleForm({
      name: r.name,
      description: r.description || '',
      color: r.color || 'blue',
      modules: Array.isArray(r.modules) ? [...r.modules] : [],
      permissions: Array.isArray(r.permissions) ? [...r.permissions] : [],
    });
    setRoleDialogOpen(true);
  };

  const handleSaveRole = async () => {
    if (!roleForm.name.trim()) {
      toast.error('Role name is required');
      return;
    }
    try {
      if (editingRole) {
        await api.updateRole(editingRole.id, roleForm);
        toast.success('Role permissions updated');
      } else {
        await api.createRole(roleForm);
        toast.success('Custom role created');
      }
      setRoleDialogOpen(false);
      window.dispatchEvent(new Event('rmc_auth_refresh'));
      loadAllData();
    } catch (err: any) {
      toast.error('Failed to save role', { description: err.message });
    }
  };

  const handleDeleteRole = async (r: Role) => {
    try {
      await api.deleteRole(r.id);
      toast.success('Custom role deleted');
      loadAllData();
    } catch (err: any) {
      toast.error('Failed to delete role', { description: err.message });
    }
  };

  if (permittedTabs.length === 0) {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <Card className="border-destructive/30">
          <CardContent className="py-10 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-destructive mx-auto" />
            <h2 className="text-lg font-semibold">No Security Module Permissions</h2>
            <p className="text-sm text-muted-foreground">
              Your role does not have access to Personnel, Security Matrix, or Audit Trail.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const isFormSuperAdmin = userForm.roleId === 'super_admin' || userForm.roleId === 'superadmin';
  const isFormAllPlantsRole = isFormSuperAdmin || userForm.roleId === 'admin';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#263746]">User & Role Security (RBAC)</h1>
          <p className="text-sm text-[#64748B]">
            Manage personnel accounts, plant assignments, granular permissions, and live MySQL security audit logs.
          </p>
        </div>
        {canRefresh && (
          <Button variant="outline" size="sm" onClick={loadAllData} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        )}
      </div>

      {/* Top Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide">
              {effectivePlantId === 'all' ? 'Total Users (All Plants)' : 'Plant Users'}
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#F28C00] tabular-nums flex items-center justify-between">
              {filteredUsers.length}
              <Users className="h-5 w-5 text-[#263746]" />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide">Total Roles</CardDescription>
            <CardTitle className="text-2xl font-bold text-[#F28C00] tabular-nums flex items-center justify-between">
              {roles.length}
              <ShieldCheck className="h-5 w-5 text-[#56A9E8]" />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide">Active Operator</CardDescription>
            <CardTitle className="text-base font-bold text-[#263746] truncate">
              {currentUser?.name || 'Unknown'}
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-[#64748B]">
            {currentUser?.roleName}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wide">Security Engine</CardDescription>
            <CardTitle className="text-base flex items-center gap-2 text-emerald-600">
              <Database className="h-4 w-4" />
              Enforced (scrypt + HMAC)
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          {canUsersTab && (
            <TabsTrigger value="users" className="gap-1.5">
              <Users className="h-4 w-4" />
              Personnel
            </TabsTrigger>
          )}
          {canRolesTab && (
            <TabsTrigger value="roles" className="gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              Security Matrix
            </TabsTrigger>
          )}
          {canAuditTab && (
            <TabsTrigger value="audit" className="gap-1.5">
              <History className="h-4 w-4" />
              Audit Trail
            </TabsTrigger>
          )}
        </TabsList>

        {/* 1. PERSONNEL TAB */}
        {canUsersTab && (
          <TabsContent value="users" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full max-w-sm">
                <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Search users by name, username, role, or plant..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              {canCreateUser && (
                <Button size="sm" onClick={openCreateUser}>
                  <UserPlus className="h-4 w-4 mr-1.5" />
                  Create User
                </Button>
              )}
            </div>

            <Card>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Operator</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Assigned Plant</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Print Images Access</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.map((u) => {
                    const isTargetSuper = u.roleId === 'super_admin';
                    const matchedPlant = plants.find((p) => p.id === u.plantId);
                    const displayPlant = isTargetSuper || u.plantId === 'all'
                      ? 'All Plants'
                      : (matchedPlant?.name || u.plantName || u.plantId || 'PL01');
                    return (
                      <TableRow key={u.id}>
                        <TableCell>
                          <div className="font-medium">{u.name}</div>
                          <div className="text-xs text-muted-foreground">
                            @{u.username} • {u.email}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{u.roleName}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={isTargetSuper || u.plantId === 'all' ? 'secondary' : 'outline'} className="gap-1">
                            <Factory className="h-3 w-3" />
                            {displayPlant}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={u.status === 'active' ? 'default' : 'secondary'}
                            className="cursor-pointer"
                            onClick={() => canEditUser && (!isTargetSuper || isSuperAdmin) && handleToggleUserStatus(u)}
                          >
                            {u.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Switch
                            checked={Boolean(u.allowPrintImages)}
                            disabled={!canPrintImagesControl || (isTargetSuper && !isSuperAdmin)}
                            onCheckedChange={(checked) => handleTogglePrintImages(u, checked)}
                          />
                        </TableCell>
                        <TableCell className="text-right space-x-1">
                          {canEditUser && (!isTargetSuper || isSuperAdmin) && (
                            <Button variant="outline" size="sm" onClick={() => openEditUser(u)}>
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDeleteUser && !isTargetSuper && u.id !== currentUser?.id && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive"
                              onClick={() => handleDeleteUser(u)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {!loading && filteredUsers.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                        No users found for the selected plant.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>
        )}

        {/* 2. SECURITY MATRIX TAB */}
        {canRolesTab && (
          <TabsContent value="roles" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Configure module routes and granular tab/button permissions per role.
              </p>
              {canCreateRole && (
                <Button size="sm" onClick={openCreateRole}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Create Custom Role
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {roles.map((r) => (
                <Card key={r.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-base">{r.name}</CardTitle>
                        <CardDescription className="text-xs mt-1">{r.description}</CardDescription>
                      </div>
                      <Badge variant={r.isSystem ? 'secondary' : 'outline'}>
                        {r.isSystem ? 'System' : 'Custom'}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex gap-3 text-muted-foreground">
                      <span>Modules: <strong className="text-foreground">{r.modules?.length || 0}</strong></span>
                      <span>Permissions: <strong className="text-foreground">{r.permissions?.length || 0}</strong></span>
                      <span>Users: <strong className="text-foreground">{r.userCount || 0}</strong></span>
                    </div>
                    <div className="flex gap-2">
                      {canEditRole && (r.id !== 'super_admin' || isSuperAdmin) && (
                        <Button variant="outline" size="sm" onClick={() => openEditRole(r)}>
                          <Edit3 className="h-3.5 w-3.5 mr-1" />
                          Edit Matrix
                        </Button>
                      )}
                      {canDeleteRole && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive"
                          disabled={r.isSystem}
                          onClick={() => handleDeleteRole(r)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        )}

        {/* 3. AUDIT TRAIL TAB */}
        {canAuditTab && (
          <TabsContent value="audit" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <Select value={auditModuleFilter} onValueChange={setAuditModuleFilter}>
                <SelectTrigger className="w-48">
                  <SelectValue placeholder="Filter by module" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Modules</SelectItem>
                  <SelectItem value="auth">Auth</SelectItem>
                  <SelectItem value="users">Users</SelectItem>
                  <SelectItem value="roles">Roles</SelectItem>
                  <SelectItem value="device">Devices</SelectItem>
                  <SelectItem value="settings">Settings</SelectItem>
                  <SelectItem value="weighbridge">Weighbridge</SelectItem>
                </SelectContent>
              </Select>
              {canAuditRefresh && (
                <Button variant="outline" size="sm" onClick={loadAllData}>
                  <RefreshCw className="h-4 w-4 mr-1.5" />
                  Refresh Trail
                </Button>
              )}
            </div>

            <Card>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Timestamp</TableHead>
                    <TableHead>Module</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Performed By</TableHead>
                    <TableHead>Details</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAudits.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="text-xs font-mono whitespace-nowrap">
                        {a.timestamp ? new Date(a.timestamp).toLocaleString() : ''}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{a.module}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{a.action}</TableCell>
                      <TableCell className="text-xs">
                        {a.performedBy?.name || a.userName || 'System'}
                      </TableCell>
                      <TableCell className="text-xs max-w-md truncate">{a.details}</TableCell>
                      <TableCell>
                        <Badge variant={a.severity === 'warning' ? 'destructive' : 'secondary'}>
                          {a.severity || 'info'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{a.status || 'SUCCESS'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      {/* CREATE / EDIT USER DIALOG */}
      <Dialog open={userDialogOpen} onOpenChange={setUserDialogOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingUser ? 'Edit User' : 'Create User'}</DialogTitle>
            <DialogDescription>Assign role and plant access. Passwords are stored with salted scrypt hashes.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Username</Label>
              <Input
                value={userForm.username}
                disabled={Boolean(editingUser)}
                onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
              />
            </div>
            <div>
              <Label>Full Name</Label>
              <Input value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} />
            </div>
            <div>
              <Label>Email</Label>
              <Input value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
            </div>
            <div>
              <Label>{editingUser ? 'New Password (optional)' : 'Password'}</Label>
              <Input
                type="password"
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                placeholder={editingUser ? 'Leave blank to keep existing' : ''}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Role</Label>
                <Select value={userForm.roleId} onValueChange={handleRoleChangeInForm}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {roles
                      .filter((r) => isSuperAdmin || r.id !== 'super_admin')
                      .map((r) => (
                        <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Status</Label>
                <Select
                  value={userForm.status}
                  onValueChange={(v: any) => setUserForm({ ...userForm, status: v })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                    <SelectItem value="suspended">Suspended</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Assigned Plant</Label>
              {isFormAllPlantsRole ? (
                <Input
                  value={isFormSuperAdmin ? 'All Plants (Super Admin has access to all plants)' : 'All Plants (Admin has access to all plants)'}
                  disabled
                  className="bg-muted text-muted-foreground"
                />
              ) : (
                <Select
                  value={userForm.plantId}
                  disabled={!hasAllPlantsAccess}
                  onValueChange={handlePlantChangeInForm}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select Plant" />
                  </SelectTrigger>
                  <SelectContent>
                    {plants.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <Label>Allow Print Images</Label>
              <Switch
                checked={userForm.allowPrintImages}
                onCheckedChange={(v) => setUserForm({ ...userForm, allowPrintImages: v })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUserDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveUser}>Save User</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* CREATE / EDIT ROLE DIALOG */}
      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingRole ? `Edit Role: ${editingRole.name}` : 'Create Custom Role'}</DialogTitle>
            <DialogDescription>Assign accessible module routes and granular tab/action permissions.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Role Name</Label>
                <Input value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} />
              </div>
              <div>
                <Label>Color</Label>
                <Select value={roleForm.color} onValueChange={(v) => setRoleForm({ ...roleForm, color: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="blue">Blue</SelectItem>
                    <SelectItem value="emerald">Emerald</SelectItem>
                    <SelectItem value="amber">Amber</SelectItem>
                    <SelectItem value="purple">Purple</SelectItem>
                    <SelectItem value="rose">Rose</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2">
                <Label>Description</Label>
                <Input value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} />
              </div>
            </div>

            {/* Routes */}
            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between">
                <Label className="font-semibold">Accessible Routes (Modules)</Label>
                <div className="space-x-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRoleForm({ ...roleForm, modules: AVAILABLE_MODULES.map((m) => m.path) })}
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRoleForm({ ...roleForm, modules: [] })}
                  >
                    Deselect All
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {AVAILABLE_MODULES.map((m) => {
                  const checked = roleForm.modules.includes(m.path);
                  return (
                    <label key={m.path} className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => {
                          const next = v
                            ? [...roleForm.modules, m.path]
                            : roleForm.modules.filter((x) => x !== m.path);
                          setRoleForm({ ...roleForm, modules: next });
                        }}
                      />
                      <span>{m.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Granular Permissions */}
            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between">
                <Label className="font-semibold">Granular Tab & Action Permissions</Label>
                <div className="space-x-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setRoleForm({
                        ...roleForm,
                        permissions: AVAILABLE_PERMISSIONS
                          .filter((p) => isSuperAdmin || !p.superOnly)
                          .map((p) => p.id),
                      })
                    }
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRoleForm({ ...roleForm, permissions: [] })}
                  >
                    Deselect All
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {AVAILABLE_PERMISSIONS.filter((p) => isSuperAdmin || !p.superOnly).map((p) => {
                  const checked = roleForm.permissions.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => {
                          const next = v
                            ? [...roleForm.permissions, p.id]
                            : roleForm.permissions.filter((x) => x !== p.id);
                          setRoleForm({ ...roleForm, permissions: next });
                        }}
                      />
                      <span>{p.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoleDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveRole}>Save Role</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
