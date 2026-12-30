import { lazy, type ComponentType } from 'react';
import { useAuthStore } from '@/store/authStore';

type PageProps = { embedded?: boolean };
type LoadPage = () => Promise<{ default: ComponentType<PageProps> }>;

// Select by signed-in role, even when a specialist opens a shared /admin URL.
export function pageByRole(admin: LoadPage, specialist: LoadPage) {
  const AdminPage = lazy(admin);
  const SpecialistPage = lazy(specialist);

  return function RolePage(props: PageProps) {
    const isAdmin = useAuthStore((state) => state.user?.role === 'ADMIN');
    const Page = isAdmin ? AdminPage : SpecialistPage;
    return <Page {...props} />;
  };
}
