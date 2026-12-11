import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';

export interface CompanySettings {
  id?: string;
  companyName: string;
  firmName: string;
  plantName: string;
  plantCode: string;
  tagline?: string;
  logoUrl?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  email?: string;
  website?: string;
  gstin?: string;
  weighbridgeLicense?: string;
  scaleModel?: string;
  scaleCapacity?: string;
  scaleDivision?: string;
  currency?: string;
  weighbridgeDefaults?: Record<string, any>;
  invoiceTerms?: string;
  weighSlipNotes?: string;
}

const DEFAULT_COMPANY: CompanySettings = {
  id: 'default_company',
  companyName: 'Aparna RMC Enterprise',
  firmName: 'Aparna Ready Mix Concrete Pvt. Ltd.',
  plantName: 'Plant 01 • Shamshabad Central',
  plantCode: 'PLANT_001',
  tagline: 'Automated Gate-to-Exit RMC Operations',
  logoUrl: '',
  currency: '₹',
  weighbridgeDefaults: {},
};

interface CompanyContextType {
  company: CompanySettings;
  isLoading: boolean;
  updateCompany: (data: Partial<CompanySettings>) => Promise<CompanySettings>;
  uploadLogo: (logoUrl: string) => Promise<string>;
  refreshCompany: () => Promise<void>;
}

const CompanyContext = createContext<CompanyContextType | undefined>(undefined);

export const CompanyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [company, setCompany] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refreshCompany = useCallback(async () => {
    try {
      const data = await api.getCompanySettings();
      if (data) {
        setCompany({ ...DEFAULT_COMPANY, ...data });
      }
    } catch {
      // Keep default fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCompany();
  }, [refreshCompany]);

  const updateCompany = useCallback(async (data: Partial<CompanySettings>) => {
    const res = await api.updateCompanySettings(data);
    const next = { ...DEFAULT_COMPANY, ...(res.settings || data) };
    setCompany(next);
    return next;
  }, []);

  const uploadLogo = useCallback(async (logoUrl: string) => {
    const res = await api.uploadCompanyLogo(logoUrl);
    const nextUrl = res.logoUrl || logoUrl;
    setCompany((prev) => ({ ...prev, logoUrl: nextUrl }));
    return nextUrl;
  }, []);

  return (
    <CompanyContext.Provider
      value={{
        company,
        isLoading,
        updateCompany,
        uploadLogo,
        refreshCompany,
      }}
    >
      {children}
    </CompanyContext.Provider>
  );
};

export const useCompany = () => {
  const ctx = useContext(CompanyContext);
  if (!ctx) {
    throw new Error('useCompany must be used within a CompanyProvider');
  }
  return ctx;
};
