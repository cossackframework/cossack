import type { IconEntry } from '@cossackframework/solar-icons/types';

export interface DashboardModuleLink {
  label: string;
  href: string;
}

export interface DashboardModule {
  id: string;
  label: string;
  href: string;
  icon: IconEntry;
  authorization: 'authenticated' | 'admin' | { permission: string };
  placement?: 'navigation' | 'account';
  children?: DashboardModuleLink[];
  parent?: string;
  activeFor?: string;
}

export type DashboardNavigationItem = Omit<DashboardModule, 'icon' | 'authorization'> & Partial<Pick<DashboardModule, 'icon' | 'authorization'>>;

export interface DashboardStatus {
  id: string;
  label: string;
  href: string;
  count?: number;
  tone?: 'info' | 'warning' | 'error';
}

export interface DashboardNotice {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
  href?: string;
}
