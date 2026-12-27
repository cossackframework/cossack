import type { DashboardModule } from '../types';
import { Buildings2IconLine as iconSvg } from '@cossackframework/solar-icons/buildings-2';

const icon = { line: iconSvg };

const descriptor: DashboardModule = {
  id: 'tenants',
  label: 'Tenants',
  href: '/dashboard/tenants',
  icon,
  authorization: 'admin',
};

export const myTenants: DashboardModule = {
  id: 'my-tenants',
  label: 'Your tenants',
  href: '/dashboard/tenants/register',
  icon,
  authorization: 'authenticated',
};

export default descriptor;
