import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { SupplierList } from '@/components/maintenance/suppliers';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('suppliersTitle') };
}

export default function Page() {
  return <SupplierList />;
}
