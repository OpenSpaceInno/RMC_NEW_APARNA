import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, getAuthStorage } from '@/lib/api';
import type { User, Role, DemoUser, LoginCredentials } from '@/types/auth';
import { Plant, DEFAULT_PLANTS } from '@/types/plant';
import { toast } from 'sonner';

const AUTH_USER_KEY = 'rmc_auth_user';
const AUTH_TOKEN_KEY = 'rmc_auth_token';
const AUTH_ROLE_KEY = 'rmc_auth_role';
const AUTH_PLANT_KEY = 'rmc_active_plant';

export const ALL_PLANTS_OPTION: Plant = {
  id: 'all',
  code: 'ALL',
  name: 'All Plants',
  location: 'All Plant Terminals',
  city: 'Enterprise',
  capacityPerHour: 0,
  status: 'active',
};

// Exported RBAC Helper Functions
export function isSuperAdminRole(user: User | null | undefined, role?: Role | null): boolean {
  const roleId = String(role?.id || user?.roleId || user?.role?.id || '').toLowerCase();
  const perms = role?.permissions || user?.role?.permissions || [];
  return roleId === 'super_admin' || roleId === 'superadmin' || perms.includes('all:manage') || perms.includes('*');
}

export function hasAllPlantsRole(user: User | null | undefined, role?: Role | null): boolean {
  if (isSuperAdminRole(user, role)) return true;
  const roleId = String(role?.id || user?.roleId || user?.role?.id || '').toLowerCase();
  return roleId === 'admin' || user?.plantId === 'all';
}

export function hasPermission(role: Role | null | undefined, perm: string, user?: User | null): boolean {
  if (isSuperAdminRole(user, role)) return true;
  const perms = role?.permissions || user?.role?.permissions || [];
  return perms.includes(perm);
}

export function canUserPrintImages(user: User | null | undefined, role?: Role | null): boolean {
  if (isSuperAdminRole(user, role)) return true;
  if (user?.allowPrintImages) return true;
  return hasPermission(role, 'weighbridge:print_images', user);
}

export function canAccessRoute(role: Role | null | undefined, path: string, user?: User | null): boolean {
  if (isSuperAdminRole(user, role)) return true;
  const modules = role?.modules || user?.role?.modules || [];
  if (modules.includes('*')) return true;

  // Normalize settings aliases
  if (path === '/company-settings' || path === '/settings') {
    return modules.includes('/settings') || modules.includes('/company-settings');
  }
  if (path === '/dashboard' || path === '/') {
    return modules.includes('/') || modules.includes('/dashboard');
  }
  return modules.includes(path);
}

interface AuthContextType {
  user: User | null;
  role: Role | null;
  token: string | null;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  hasAllPlantsAccess: boolean;
  isPlantUser: boolean;
  isLoading: boolean;
  demoUsers: DemoUser[];
  roles: Role[];
  plants: Plant[];
  activePlant: Plant;
  switchPlant: (plantId: string) => void;
  refreshPlants: () => Promise<void>;
  login: (credentials: LoginCredentials) => Promise<boolean>;
  switchRole: (roleId: string) => Promise<boolean>;
  logout: () => void;
  reloadSession: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  hasAccess: (path: string) => boolean;
  canAccessRoute: (path: string) => boolean;
  hasPermission: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    try {
      const storage = getAuthStorage();
      const stored = storage?.getItem(AUTH_USER_KEY);
      if (stored) return JSON.parse(stored);
    } catch {
      // ignore
    }
    return null;
  });

  const [role, setRole] = useState<Role | null>(() => {
    try {
      const storage = getAuthStorage();
      const storedRole = storage?.getItem(AUTH_ROLE_KEY);
      if (storedRole) return JSON.parse(storedRole);
      const storedUser = storage?.getItem(AUTH_USER_KEY);
      if (storedUser) return JSON.parse(storedUser)?.role || null;
    } catch {
      // ignore
    }
    return null;
  });

  const [token, setToken] = useState<string | null>(() => {
    try {
      const storage = getAuthStorage();
      return storage?.getItem(AUTH_TOKEN_KEY) || null;
    } catch {
      return null;
    }
  });

  const [demoUsers, setDemoUsers] = useState<DemoUser[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [activePlant, setActivePlant] = useState<Plant>(() => {
    try {
      const storage = getAuthStorage();
      const storedPlant = storage?.getItem(AUTH_PLANT_KEY);
      if (storedPlant) return JSON.parse(storedPlant);
    } catch {
      // ignore
    }
    return ALL_PLANTS_OPTION;
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const saveAuthSession = useCallback((newUser: User | null, newToken: string | null, newRole?: Role | null) => {
    const storage = getAuthStorage();
    if (newUser && newToken) {
      const resolvedRole = newRole || newUser.role || null;
      const mergedUser = resolvedRole ? { ...newUser, role: resolvedRole } : newUser;
      storage?.setItem(AUTH_USER_KEY, JSON.stringify(mergedUser));
      storage?.setItem(AUTH_TOKEN_KEY, newToken);
      if (resolvedRole) {
        storage?.setItem(AUTH_ROLE_KEY, JSON.stringify(resolvedRole));
      }
      setUser(mergedUser);
      setRole(resolvedRole);
      setToken(newToken);
    } else {
      storage?.removeItem(AUTH_USER_KEY);
      storage?.removeItem(AUTH_TOKEN_KEY);
      storage?.removeItem(AUTH_ROLE_KEY);
      storage?.removeItem(AUTH_PLANT_KEY);
      setUser(null);
      setRole(null);
      setToken(null);
    }
  }, []);

  const reloadSession = useCallback(async () => {
    const storage = getAuthStorage();
    const currentToken = storage?.getItem(AUTH_TOKEN_KEY);
    if (!currentToken) return;
    try {
      const data = await api.getCurrentUser();
      if (data && data.user) {
        saveAuthSession(data.user, currentToken, data.role || data.user.role);
      }
    } catch (err) {
      console.warn('Could not reload session:', err);
    }
  }, [saveAuthSession]);

  // Listen to live permission refresh & session expiration events
  useEffect(() => {
    const handleRefresh = () => {
      reloadSession();
    };
    const handleExpired = () => {
      saveAuthSession(null, null, null);
    };
    window.addEventListener('rmc_auth_refresh', handleRefresh);
    window.addEventListener('rmc_auth_expired', handleExpired);
    return () => {
      window.removeEventListener('rmc_auth_refresh', handleRefresh);
      window.removeEventListener('rmc_auth_expired', handleExpired);
    };
  }, [reloadSession, saveAuthSession]);

  const refreshPlants = useCallback(async () => {
    if (!token) return;
    try {
      const plantsData = await api.getPlants();
      if (Array.isArray(plantsData) && plantsData.length > 0) {
        setPlants(plantsData);
        if (activePlant.id !== 'all') {
          const found = plantsData.find((p) => p.id === activePlant.id);
          if (found) {
            setActivePlant(found);
            getAuthStorage()?.setItem(AUTH_PLANT_KEY, JSON.stringify(found));
          }
        }
      }
    } catch {
      // ignore
    }
  }, [activePlant.id, token]);

  const switchPlant = useCallback(async (plantId: string) => {
    const storage = getAuthStorage();
    if (plantId === 'all') {
      setActivePlant(ALL_PLANTS_OPTION);
      storage?.setItem(AUTH_PLANT_KEY, JSON.stringify(ALL_PLANTS_OPTION));
      toast.success('Plant Filter Switched', { description: 'Now viewing All Plants' });
      return;
    }
    let target = plants.find((p) => p.id === plantId || p.code === plantId);
    if (!target && token) {
      try {
        const fresh = await api.getPlants();
        if (Array.isArray(fresh) && fresh.length > 0) {
          setPlants(fresh);
          target = fresh.find((p) => p.id === plantId || p.code === plantId);
        }
      } catch {
        // ignore
      }
    }
    const effectivePlant: Plant = target || DEFAULT_PLANTS[0];
    setActivePlant(effectivePlant);
    storage?.setItem(AUTH_PLANT_KEY, JSON.stringify(effectivePlant));
    toast.success('Plant Terminal Switched', {
      description: `Now monitoring ${effectivePlant.name}`,
    });
  }, [plants, token]);

  // Verify existing session and load roles/plants when authenticated
  useEffect(() => {
    let mounted = true;
    async function initSession() {
      if (!token) {
        try {
          const [demosRes, plantsRes] = await Promise.allSettled([
            api.getDemoUsers(),
            api.getPlants(),
          ]);
          if (mounted && demosRes.status === 'fulfilled' && Array.isArray(demosRes.value)) {
            setDemoUsers(demosRes.value);
          }
          if (mounted && plantsRes.status === 'fulfilled' && Array.isArray(plantsRes.value)) {
            setPlants(plantsRes.value);
          }
        } catch {
          // ignore
        }
        return;
      }

      setIsLoading(true);
      try {
        const [meRes, rolesRes, plantsRes] = await Promise.allSettled([
          api.getCurrentUser(),
          api.getRoles(),
          api.getPlants(),
        ]);

        if (!mounted) return;
        if (meRes.status === 'fulfilled' && meRes.value?.user) {
          saveAuthSession(meRes.value.user, token, meRes.value.role || meRes.value.user.role);
        }
        if (rolesRes.status === 'fulfilled' && Array.isArray(rolesRes.value)) {
          setRoles(rolesRes.value);
        }
        if (plantsRes.status === 'fulfilled' && Array.isArray(plantsRes.value)) {
          setPlants(plantsRes.value);
          const resolvedUser = meRes.status === 'fulfilled' && meRes.value?.user ? meRes.value.user : user;
          const resolvedRole = meRes.status === 'fulfilled' && meRes.value?.role ? meRes.value.role : role;
          if (resolvedUser && !hasAllPlantsRole(resolvedUser, resolvedRole) && plantsRes.value.length > 0) {
            const assigned = plantsRes.value.find((p) => p.id === resolvedUser.plantId) || plantsRes.value[0];
            if (assigned) {
              setActivePlant(assigned);
              getAuthStorage()?.setItem(AUTH_PLANT_KEY, JSON.stringify(assigned));
            }
          }
        }
      } finally {
        if (mounted) setIsLoading(false);
      }
    }
    initSession();
    return () => {
      mounted = false;
    };
  }, [token, saveAuthSession]);

  const login = async (credentials: LoginCredentials): Promise<boolean> => {
    setIsLoading(true);
    try {
      const response = await api.login(credentials);
      if (response && response.success && response.user && response.token) {
        const resolvedRole = response.role || response.user.role || null;
        saveAuthSession(response.user, response.token, resolvedRole);

        if (!hasAllPlantsRole(response.user, resolvedRole)) {
          const targetPlant = plants.find((p) => p.id === response.user.plantId) || DEFAULT_PLANTS[0];
          setActivePlant(targetPlant);
          getAuthStorage()?.setItem(AUTH_PLANT_KEY, JSON.stringify(targetPlant));
        } else {
          setActivePlant(ALL_PLANTS_OPTION);
          getAuthStorage()?.setItem(AUTH_PLANT_KEY, JSON.stringify(ALL_PLANTS_OPTION));
        }

        toast.success(`Authenticated: ${response.user.name}`, {
          description: `Logged in as ${resolvedRole?.name || response.user.roleName}`,
        });
        return true;
      }
      return false;
    } catch (error: any) {
      toast.error('Authentication Failed', {
        description: error.message || 'Invalid credentials or inactive account',
      });
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const switchRole = async (roleId: string): Promise<boolean> => {
    return login({ roleId });
  };

  const logout = useCallback(() => {
    const currentToken = getAuthStorage()?.getItem(AUTH_TOKEN_KEY);
    // 1. Clear session synchronously FIRST
    saveAuthSession(null, null, null);

    // 2. Abort/notify backend logout with short timeout
    if (currentToken) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      api.logoutSession(controller.signal).catch(() => {}).finally(() => clearTimeout(timeout));
    }

    toast.info('Signed Out', {
      description: 'Terminal session cleared.',
    });
  }, [saveAuthSession]);

  const isSuperAdmin = isSuperAdminRole(user, role);
  const hasAllPlantsAccess = hasAllPlantsRole(user, role);
  const isPlantUser = !hasAllPlantsAccess && user?.roleId !== 'super_admin' && user?.roleId !== 'admin';

  const checkRouteAccess = useCallback(
    (path: string): boolean => canAccessRoute(role, path, user),
    [role, user]
  );

  const checkPermission = useCallback(
    (perm: string): boolean => hasPermission(role, perm, user),
    [role, user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        token,
        isAuthenticated: Boolean(user && token),
        isSuperAdmin,
        hasAllPlantsAccess,
        isPlantUser,
        isLoading,
        demoUsers,
        roles,
        plants,
        activePlant,
        switchPlant,
        refreshPlants,
        login,
        switchRole,
        logout,
        reloadSession,
        refreshUserData: reloadSession,
        hasAccess: checkRouteAccess,
        canAccessRoute: checkRouteAccess,
        hasPermission: checkPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
