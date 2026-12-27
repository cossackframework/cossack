import type { DashboardModule } from '../types';
import { UserCircleIconLine as iconSvg } from '@cossackframework/solar-icons/user-circle';

const icon = { line: iconSvg };

const descriptor: DashboardModule = {
  id: 'settings',
  label: 'Profile settings',
  href: '/dashboard/profile',
  icon,
  authorization: 'authenticated',
  placement: 'account',
};

export default descriptor;
