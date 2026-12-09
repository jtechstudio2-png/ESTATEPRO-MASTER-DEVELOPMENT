import { PropertyLeasesTab } from '@/components/lettings/record-tabs';

export default async function PropertyLeasesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PropertyLeasesTab propertyId={id} />;
}
