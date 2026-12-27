import type { DashboardModule } from '../types';
import { MonitorSmartphoneIconLine as iconSvg } from '@cossackframework/solar-icons/monitor-smartphone';

const icon = { line: iconSvg };

const descriptor: DashboardModule = {
  id: 'sessions',
  label: 'Sessions',
  href: '/dashboard/sessions',
  icon,
  authorization: 'authenticated',
  placement: 'account',
};

export default descriptor;
