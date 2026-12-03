import { requireArea } from '@/lib/supabase/guard';
import { AppearanceSettings } from '@/components/theme/AppearanceSettings';

export const metadata = {
  title: 'Themes — Admin',
};

export default async function AdminThemesPage() {
  await requireArea('admin.appearance');
  return <AppearanceSettings />;
}
