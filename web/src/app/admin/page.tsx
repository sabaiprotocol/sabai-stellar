import type { Metadata } from 'next';
import { AdminView } from '@/components/operator/AdminView';

export const metadata: Metadata = {
  title: 'Admin — Sabai RWA on Stellar',
};

export default function AdminPage() {
  return <AdminView />;
}
